import { USER_AGENT, VERSION, discard, failure, field, statusReason } from "./vendors.js"

const MAX_BYTES = 10 * 1024 * 1024
const LATEST_PROTOCOL_VERSION = "2025-11-25"
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2025-11-25", "2025-06-18", "2025-03-26"])
const MAX_TOOL_PAGES = 20

const invalid = (label, what) => new Error(`Invalid ${label} MCP response: ${what}`)
const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value)

function secretsOf(headers) {
  const out = []
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (typeof value !== "string" || !value) continue
    const key = name.toLowerCase()
    if (key === "authorization" || key === "x-api-key") out.push(value)
    if (key === "authorization") {
      const token = value.replace(/^Bearer\s+/i, "")
      if (token) out.push(token)
    }
  }
  return out
}

function redact(error, secrets) {
  let message = String(error?.message ?? error)
  const ordered = [...new Set(secrets.filter(Boolean).map(String))].sort((a, b) => b.length - a.length)
  for (const secret of ordered) {
    message = message.split(secret).join("[redacted]")
  }
  message = message.slice(0, 300)
  if (error instanceof Error) {
    error.message = message
    return error
  }
  return new Error(message)
}

function headersFor(extra) {
  return {
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
    ...extra,
  }
}

async function send(fetchImpl, url, init, signal) {
  let res
  try {
    res = await fetchImpl(url, { ...init, signal, redirect: "manual" })
  } catch {
    if (signal?.aborted) throw new Error("no answer in time")
    throw new Error("request failed")
  }
  if (res.status >= 300 && res.status < 400) {
    discard(res)
    throw new Error(`${res.status}: it sends the search on to another address, which isn't given its key; set that address instead`)
  }
  if (res.status < 200 || res.status >= 300) {
    const retryAfter = res.headers?.get?.("retry-after") ?? ""
    discard(res)
    throw failure(res.status, statusReason(res.status), retryAfter)
  }
  return res
}

function matching(message, id, label) {
  if (!isPlainObject(message)) throw invalid(label, "expected a JSON-RPC message")
  if (message.id !== id) return undefined
  if (message.jsonrpc !== "2.0") throw invalid(label, "expected JSON-RPC 2.0")
  if (message.error !== undefined) {
    const code = field(message.error, "code")
    if (typeof code === "number" && Number.isInteger(code)) throw new Error(`${label} MCP error (code ${code})`)
    throw new Error(`${label} MCP error`)
  }
  if (!isPlainObject(message.result)) throw invalid(label, "missing result")
  return message.result
}

function parseJSON(raw, label) {
  try {
    return JSON.parse(raw)
  } catch {
    throw invalid(label, "malformed JSON")
  }
}

async function readEventStream(res, signal, id, label) {
  if (!res.body) throw invalid(label, "missing body")
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let data = []
  let bytes = 0
  const cancel = () => {
    try {
      const p = reader.cancel()
      if (p && typeof p.catch === "function") p.catch(() => {})
    } catch {}
  }
  const onAbort = () => cancel()
  signal?.addEventListener?.("abort", onAbort, { once: true })
  const dispatch = () => {
    const raw = data.join("\n")
    data = []
    if (!raw || raw === "[DONE]") return undefined
    return matching(parseJSON(raw, label), id, label)
  }
  const line = (value) => {
    if (value === "") return dispatch()
    if (value.startsWith("data:")) data.push(value.slice(5).replace(/^ /, ""))
    return undefined
  }
  const feed = (text) => {
    let end
    while ((end = text.indexOf("\n")) >= 0) {
      let one = text.slice(0, end)
      text = text.slice(end + 1)
      if (one.endsWith("\r")) one = one.slice(0, -1)
      const result = line(one)
      if (result !== undefined) return { rest: text, result }
    }
    return { rest: text }
  }
  try {
    for (;;) {
      if (signal?.aborted) throw new Error("no answer in time")
      let chunk
      try {
        chunk = await reader.read()
      } catch {
        if (signal?.aborted) throw new Error("no answer in time")
        throw new Error("request failed")
      }
      const { value, done } = chunk
      if (done) break
      bytes += value?.byteLength ?? 0
      if (bytes > MAX_BYTES) throw invalid(label, `payload exceeds ${MAX_BYTES} bytes`)
      buffer += decoder.decode(value, { stream: true })
      const step = feed(buffer)
      buffer = step.rest
      if (step.result !== undefined) return step.result
    }
    buffer += decoder.decode()
    if (buffer) {
      if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1)
      const result = line(buffer)
      if (result !== undefined) return result
      const last = dispatch()
      if (last !== undefined) return last
    }
    throw invalid(label, "no matching response before stream ended")
  } finally {
    signal?.removeEventListener?.("abort", onAbort)
    cancel()
    try {
      reader.releaseLock()
    } catch {}
  }
}

async function readReply(res, signal, id, label) {
  const type = String(res.headers?.get?.("content-type") ?? "").toLowerCase()
  if (type.includes("text/event-stream")) return readEventStream(res, signal, id, label)
  let raw
  try {
    raw = await res.text()
  } catch {
    if (signal?.aborted) throw new Error("no answer in time")
    throw new Error("request failed")
  }
  const result = matching(parseJSON(raw, label), id, label)
  if (result === undefined) throw invalid(label, "mismatched response ID")
  return result
}

export async function callMCPTool(endpoint, name, args, options = {}) {
  const { headers = {}, signal, fetchImpl = fetch, label = "search" } = options
  try {
    const res = await send(
      fetchImpl,
      endpoint,
      {
        method: "POST",
        headers: headersFor(headers),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      },
      signal,
    )
    const result = await readReply(res, signal, 1, label)
    if (result.isError === true) throw new Error(`${label} MCP search tool failed`)
    return result
  } catch (e) {
    throw redact(e, secretsOf(headers))
  }
}

export function extractMCPResults(result, label, options = {}) {
  const { arrayKeys = ["results"], maxJSONDepth = 1, decodeStructuredContent = false } = options
  const primary = arrayKeys[0]
  const extract = (value, depth) => {
    let decoded = value
    for (let i = 0; i < depth && typeof decoded === "string"; i++) {
      try {
        decoded = JSON.parse(decoded)
      } catch {
        return undefined
      }
    }
    if (Array.isArray(decoded)) return primary === "results" ? { results: decoded } : undefined
    if (decoded === null || typeof decoded !== "object") return undefined
    for (const key of arrayKeys) {
      if (Array.isArray(decoded[key])) return key === primary ? decoded : { ...decoded, [primary]: decoded[key] }
    }
    return undefined
  }
  const structured = extract(result?.structuredContent, decodeStructuredContent ? maxJSONDepth : 0)
  if (structured) return structured
  for (const part of Array.isArray(result?.content) ? result.content : []) {
    if (part?.type !== "text" || typeof part.text !== "string") continue
    const parsed = extract(part.text, maxJSONDepth)
    if (parsed) return parsed
  }
  throw new Error(`Invalid ${label} MCP search result: expected results array`)
}

export async function callMCPSearch(endpoint, name, args, options = {}) {
  const { label = "search", arrayKeys = ["results"], maxJSONDepth = 1, decodeStructuredContent = false } = options
  const result = await callMCPTool(endpoint, name, args, options)
  return extractMCPResults(result, label, { arrayKeys, maxJSONDepth, decodeStructuredContent })
}

const validSessionID = (value) =>
  typeof value === "string" && value.length > 0 && [...value].every((c) => c.charCodeAt(0) >= 0x21 && c.charCodeAt(0) <= 0x7e)

export async function callSessionMCPTool(options) {
  const { endpoint, headers = {}, toolNames = [], argumentsForSchema, signal, fetchImpl = fetch, label = "search" } = options
  let sessionID
  let protocolVersion
  let requestID = 0
  const knownSessionIDs = new Set()

  const head = () => ({
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    "User-Agent": USER_AGENT,
    ...headers,
    ...(sessionID ? { "Mcp-Session-Id": sessionID } : {}),
    ...(protocolVersion ? { "MCP-Protocol-Version": protocolVersion } : {}),
  })
  const request = async (method, params) => {
    const id = ++requestID
    const body = { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }
    const res = await send(fetchImpl, endpoint, { method: "POST", headers: head(), body: JSON.stringify(body) }, signal)
    return { res, result: await readReply(res, signal, id, label) }
  }
  const notify = async (method) => {
    const res = await send(fetchImpl, endpoint, { method: "POST", headers: head(), body: JSON.stringify({ jsonrpc: "2.0", method }) }, signal)
    discard(res)
  }
  const secrets = () => [...secretsOf(headers), ...knownSessionIDs]

  const initializeSession = async () => {
    const initializeID = ++requestID
    const res = await send(
      fetchImpl,
      endpoint,
      {
        method: "POST",
        headers: head(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: initializeID,
          method: "initialize",
          params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "magpie-search-mix", version: VERSION } },
        }),
      },
      signal,
    )
    const initialized = await readReply(res, signal, initializeID, label)
    const sid = String(res.headers?.get?.("mcp-session-id") ?? "").trim()
    if (!sid) throw invalid(label, "missing session ID")
    if (!validSessionID(sid)) throw invalid(label, "invalid session ID")
    sessionID = sid
    knownSessionIDs.add(sid)

    const negotiated = initialized.protocolVersion
    if (typeof negotiated !== "string" || !SUPPORTED_PROTOCOL_VERSIONS.has(negotiated)) {
      throw invalid(label, "unsupported protocol version")
    }
    protocolVersion = negotiated

    if (!isPlainObject(initialized.capabilities) || !isPlainObject(initialized.capabilities.tools)) {
      throw invalid(label, "server does not support tools")
    }
  }

  const discoverTools = async () => {
    await notify("notifications/initialized")
    const allTools = []
    const seenCursors = new Set()
    let cursor
    let pageCount = 0
    for (;;) {
      pageCount++
      const { result: listed } = await request("tools/list", cursor === undefined ? {} : { cursor })
      if (!Array.isArray(listed?.tools)) throw invalid(label, "tools must be an array")
      allTools.push(...listed.tools)
      if (typeof toolNames[0] === "string" && allTools.some((entry) => entry?.name === toolNames[0])) break
      const nextCursor = listed.nextCursor
      if (nextCursor === undefined || nextCursor === null || nextCursor === "") break
      if (typeof nextCursor !== "string") throw invalid(label, "invalid pagination cursor")
      if (seenCursors.has(nextCursor)) throw invalid(label, "repeated pagination cursor")
      if (pageCount >= MAX_TOOL_PAGES) throw invalid(label, "too many tool pages")
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
    return allTools
  }

  try {
    let tools
    for (let attempt = 0; attempt < 2; attempt++) {
      await initializeSession()
      try {
        tools = await discoverTools()
        break
      } catch (err) {
        if (err?.status === 404 && sessionID) {
          sessionID = undefined
          protocolVersion = undefined
          if (attempt === 0 && !signal?.aborted) continue
        }
        throw err
      }
    }
    const tool = toolNames.map((name) => tools.find((entry) => entry?.name === name)).find(Boolean)
    if (!tool) {
      throw new Error(`${label} MCP server did not publish a supported Web Search tool`)
    }
    const schema = isPlainObject(tool.inputSchema) ? tool.inputSchema : {}
    const args = await argumentsForSchema(schema, tool.name)
    let callReply
    try {
      callReply = await request("tools/call", { name: tool.name, arguments: args })
    } catch (err) {
      if (err?.status === 404) {
        sessionID = undefined
        protocolVersion = undefined
      }
      throw err
    }
    if (callReply.result.isError === true) throw new Error(`${label} MCP search tool failed`)
    return { result: callReply.result, toolName: tool.name, schema, arguments: args }
  } catch (error) {
    throw redact(error, secrets())
  } finally {
    if (sessionID) {
      try {
        const res = await fetchImpl(endpoint, { method: "DELETE", headers: head(), redirect: "manual", signal: AbortSignal.timeout(1000) })
        discard(res)
      } catch {}
    }
  }
}
