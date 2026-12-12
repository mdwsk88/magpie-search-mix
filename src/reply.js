// One budget per response, measured on the bytes fetch gives us, before UTF-8 decoding.
const MAX_BYTES = 10 * 1024 * 1024
const tooLarge = `payload exceeds ${MAX_BYTES} bytes`
const unexpected = (what) => new Error(`unexpected reply: ${what}`)
const readFailure = (signal) => new Error(signal?.aborted ? "no answer in time" : "request failed")

// A cancelled stream can take arbitrarily long to settle. Never hold up the next source.
function cancel(stream) {
  try {
    stream?.cancel?.()?.catch?.(() => {})
  } catch {}
}

export function discard(res) {
  try {
    cancel(res?.body)
  } catch {}
}

// SSE can return at the matching event. Leaving this iterator early also cancels the reader.
export async function* readChunks(res, signal, invalid = unexpected) {
  let reader
  try {
    const body = res.body
    if (body === null) return
    reader = body.getReader()
  } catch {
    throw readFailure(signal)
  }
  const decoder = new TextDecoder()
  let bytes = 0
  let finished = false
  const stop = () => {
    if (!finished) cancel(reader)
    finished = true
  }
  signal?.addEventListener?.("abort", stop, { once: true })
  try {
    for (;;) {
      if (signal?.aborted) throw readFailure(signal)
      let chunk
      try {
        chunk = await reader.read()
      } catch {
        throw readFailure(signal)
      }
      // cancel() can resolve an outstanding read with done: true.
      if (signal?.aborted) throw readFailure(signal)
      if (chunk.done) {
        finished = true
        break
      }
      if (!(chunk.value instanceof Uint8Array)) throw readFailure(signal)
      bytes += chunk.value.byteLength
      if (bytes > MAX_BYTES) throw invalid(tooLarge)
      yield decoder.decode(chunk.value, { stream: true })
    }
    const tail = decoder.decode()
    if (tail) yield tail
  } finally {
    signal?.removeEventListener?.("abort", stop)
    stop()
    try {
      reader.releaseLock()
    } catch {}
  }
}

export async function readText(res, signal, invalid = unexpected) {
  // Content-Length may be absent, wrong or the compressed length. Only use it
  // to reject an oversized identity response early. Always count actual bytes.
  const length = res.headers?.get?.("content-length")
  const encoding = res.headers?.get?.("content-encoding")?.toLowerCase()
  const oversized = (!encoding || encoding === "identity") && /^\d+$/.test(length) && Number(length) > MAX_BYTES
  if (signal?.aborted || oversized) {
    discard(res)
    if (signal?.aborted) throw readFailure(signal)
    throw invalid(tooLarge)
  }
  let text = ""
  for await (const chunk of readChunks(res, signal, invalid)) text += chunk
  return text
}
