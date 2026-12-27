(() => {
  "use strict"
  const { icon, svg, badge } = globalThis.mixArt
  const form = globalThis.mixForm
  const catalog = globalThis.mixCatalog
  const bridge = globalThis.magpie
  const $ = id => document.getElementById(id)
  const el = (tag, cls, ...children) => {
    const n = document.createElement(tag)
    n.className = cls
    n.append(...children)
    return n
  }
  const modal = $("modal")
  const defaults = { width: 2, order: "listed", perSourceSeconds: 10 }
  let strategy = { ...defaults }
  let rows = ["you", "parallel"].map(form.blank)
  let sample = true
  let language = 0
  let userLanguage = false
  let revision = 0
  let copying = false
  let drag = null
  const t = (k, n) => globalThis.mixStrings[k][language].replace("{n}", n ?? "")
  const name = id => {
    const local = { volcengine: "豆包搜索", wsa: "元宝搜索", "moonshot-cn": "Moonshot 中国", zhipu: "智谱", "zhipu-coding": "智谱编程套餐" }
    return (!language && local[id]) || catalog[id].name
  }
  const mark = id => badge(id, name(id))
  const btn = (cls, symbol, label, action) => {
    const b = el("button", cls)
    if (symbol) b.append(icon(symbol))
    if (cls.includes("square")) {
      b.title = label
      b.setAttribute("aria-label", label)
    } else b.append(label)
    b.onclick = action
    return b
  }
  const buttonLabel = (id, symbol, label) => $(id).replaceChildren(icon(symbol), t(label))
  const square = (symbol, label, fn) => btn("square " + symbol, symbol, label, fn)
  const note = (node, text, symbol) => node.replaceChildren(...(symbol ? [icon(symbol), text] : [text]))
  function resetCopies() {
    buttonLabel("copy", "copy", "copy")
    buttonLabel("copy-options", "copy", "copyOptions")
    $("option-note").textContent = ""
  }
  function changed() {
    sample = false
    $("subtitle").textContent = t("intro")
    revision++
    resetCopies()
  }
  function close() {
    modal.querySelectorAll("input,textarea").forEach(n => { n.value = "" })
    modal.close()
    $("modal-body").replaceChildren()
    $("modal-actions").replaceChildren()
  }
  function dialog(title, body, buttons, cls = "") {
    modal.className = cls
    $("modal-title").textContent = t(title)
    $("modal-body").replaceChildren(...body)
    $("modal-actions").replaceChildren(...buttons)
    modal.showModal()
  }
  $("close").onclick = close
  modal.addEventListener("cancel", e => { e.preventDefault(); close() })
  modal.addEventListener("click", e => {
    const r = modal.getBoundingClientRect()
    if (e.target === modal && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close()
  })
  const cancel = () => btn("outline", "", t("cancel"), close)
  $("guide").onclick = () => {
    const sections = [["choose", "chooseHelp", "formatOnly"], ["apply", "destination", "guideOptions"],
      ["replace", "replaceSteps"], ["avoid", "avoidHelp"], ["safety", "safetyHelp"]]
    dialog("guide", sections.map(([title, ...lines]) => el("section", "", el("h3", "", t(title)),
      ...lines.map(k => el("p", "", t(k))))), [btn("primary", "", t("done"), close)], "guide")
  }
  function updateRows(next = rows) {
    rows = next
    changed()
    draw()
  }
  $("clear").onclick = () => {
    dialog("clearTitle", [el("p", "", t("clearText"))], [cancel(), btn("danger", "", t("clear"), () => {
      close()
      strategy = { ...defaults }
      $("options").open = false
      updateRows([])
      $("add").focus()
    })])
  }

  function protectedField(label) {
    const input = el("input", "")
    input.type = "password"
    input.autocomplete = "off"
    input.spellcheck = false
    input.autocapitalize = "none"
    input.setAttribute("autocorrect", "off")
    input.setAttribute("aria-label", label)
    input.setAttribute("data-1p-ignore", "")
    input.setAttribute("data-lpignore", "true")
    input.dir = "ltr"
    return input
  }
  // Single-line inputs silently remove line breaks on paste. Reject a
  // multi-line value explicitly rather than joining two different keys.
  function guardPaste(input, fail) {
    input.addEventListener("paste", e => {
      if (/[\r\n]/.test(e.clipboardData?.getData("text/plain") || "")) {
        e.preventDefault()
        fail()
      }
    })
  }
  $("import").onclick = () => {
    const input = protectedField(t("importHint"))
    input.placeholder = t("importHint")
    const err = el("p", "error")
    err.setAttribute("role", "alert")
    const submit = () => {
      const result = form.decode(input.value)
      if (result.error) {
        err.textContent = (result.at ? t("sourceAt", result.at) + " · " : "") + t(result.error)
        input.setAttribute("aria-invalid", "true")
        input.focus()
        return
      }
      close()
      updateRows(result.rows.map(row => ({ ...row, expanded: !!row.url || row.keys.length > 1 })))
    }
    guardPaste(input, () => { input.value = ""; err.textContent = t("badPaste") })
    input.oninput = () => { err.textContent = ""; input.removeAttribute("aria-invalid") }
    input.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) submit() }
    dialog("import", [el("p", "", t("importHelp")), input, err], [cancel(), btn("primary", "import", t("replaceDraft"), submit)], "import")
    input.focus()
  }

  function picker() {
    const existing = new Set(rows.map(r => r.vendor))
    const chosen = new Set(existing)
    const warning = el("p", "warn")
    warning.setAttribute("role", "status")
    const input = el("input", "")
    input.type = "search"
    input.placeholder = t("find")
    input.setAttribute("aria-label", t("find"))
    input.autocomplete = "off"
    input.spellcheck = false
    const tabs = el("div", "tabs")
    const list = el("div", "choices")
    const add = btn("primary", "check", "", () => {
      const kept = rows.filter(r => chosen.has(r.vendor))
      const additions = [...chosen].filter(id => !existing.has(id)).map(form.blank)
      close()
      updateRows([...kept, ...additions])
      const first = $("list").children[kept.length]
      first?.scrollIntoView({ block: "nearest" })
      first?.querySelector('input[aria-invalid="true"]')?.focus({ preventScroll: true })
    })
    function refresh() {
      const removed = rows.filter(r => !chosen.has(r.vendor)).length
      warning.textContent = removed ? t("removing", removed) : ""
      add.disabled = !chosen.size || (!removed && chosen.size === existing.size)
      add.replaceChildren(icon("check"), t("addSelected") + " (" + chosen.size + ")")
    }
    // Make the current mix easy to review without moving the checkboxes
    // underneath the user while they change their selection.
    const remaining = Object.keys(catalog).filter(id => !existing.has(id)).sort((a, b) => a.localeCompare(b, "en"))
    const entries = [...existing, ...remaining]
    const groups = {
      all: entries, optional: entries.filter(id => catalog[id].keyOptional),
      required: entries.filter(id => !catalog[id].keyOptional),
    }
    let group = "all"
    function fill() {
      const term = input.value.toLowerCase().trim()
      list.replaceChildren()
      list.scrollTop = 0
      for (const id of groups[group]) {
        const spec = catalog[id]
        if (!(id + " " + name(id) + " " + spec.name).toLowerCase().includes(term)) continue
        const box = el("input", "")
        box.type = "checkbox"
        box.value = id
        box.setAttribute("aria-label", name(id))
        box.checked = chosen.has(id)
        box.onchange = () => {
          if (box.checked) chosen.add(id)
          else chosen.delete(id)
          refresh()
        }
        const tag = spec.needsURL ? "requiredAddress" : spec.keyOptional ? "optional" : "required"
        list.append(el("label", "choice", mark(id),
          el("span", "text", el("strong", "", name(id)), el("small", "", t(tag))), box))
      }
      if (!list.children.length) list.append(el("p", "empty", t("none")))
      for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.group === group))
    }
    for (const [k, ids] of Object.entries(groups)) {
      const tab = btn("", "", t(k) + " " + ids.length, () => { group = k; fill() })
      tab.dataset.group = k
      tabs.append(tab)
    }
    input.oninput = fill
    refresh()
    fill()
    dialog("add", [el("div", "finder", icon("search"), input), tabs, list, warning], [cancel(), add], "picker")
    input.focus()
  }
  $("add").onclick = picker

  function move(from, to) {
    if (to < 0 || to >= rows.length || to === from) return
    const [row] = rows.splice(from, 1)
    rows.splice(to, 0, row)
    updateRows()
    $("list").children[to].querySelector(".grip").focus({ preventScroll: true })
    $("announce").textContent = t("moved", to + 1)
  }
  function grip(index, title) {
    const handle = square("grip", t("drag") + " · " + title, () => {})
    handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown")
    handle.onkeydown = e => {
      if (!["ArrowUp", "ArrowDown"].includes(e.key)) return
      e.preventDefault()
      move(index, index + (e.key === "ArrowUp" ? -1 : 1))
    }
    handle.onpointerdown = e => {
      if (e.button || !e.isPrimary || rows.length < 2) return
      handle.setPointerCapture(e.pointerId)
      drag = { from: index, to: index }
      handle.closest(".source").classList.add("dragging")
    }
    handle.onpointermove = e => {
      if (!drag || !handle.hasPointerCapture(e.pointerId)) return
      const cards = [...$("list").children]
      const distances = cards.map(card => {
        const r = card.getBoundingClientRect()
        return Math.abs(e.clientY - r.top - r.height / 2)
      })
      drag.to = distances.indexOf(Math.min(...distances))
      cards.forEach((card, i) => {
        card.classList.toggle("before", i === drag.to && i < index)
        card.classList.toggle("after", i === drag.to && i > index)
      })
      if (e.clientY < 45) window.scrollBy(0, -18)
      if (e.clientY > innerHeight - 45) window.scrollBy(0, 18)
    }
    handle.onlostpointercapture = handle.onpointercancel = handle.onpointerup = e => {
      if (!drag) return
      const { from, to } = drag
      drag = null
      for (const card of $("list").children) card.classList.remove("dragging", "before", "after")
      if (e.type === "pointerup") move(from, to)
    }
    return handle
  }
  function fieldStatus(input, error, message) {
    input.setAttribute("aria-invalid", String(!!message))
    error.textContent = message
  }
  function keyField(row, i, j) {
    const label = name(row.vendor) + " · " + t("key") + " " + (j + 1)
    const input = protectedField(label)
    input.placeholder = t(row.keys.length === 1 && catalog[row.vendor].keyOptional ? "optionalKey" : "neededKey")
    input.value = row.keys[j]
    input.oninput = () => {
      row.keys[j] = input.value
      changed()
      validate()
    }
    const error = el("div", "error")
    error.id = "key-" + i + "-" + j
    input.setAttribute("aria-describedby", error.id)
    guardPaste(input, () => { error.textContent = t("badPaste") })
    const toggle = square("eye", t("show") + label, () => {
      const masked = input.type === "password"
      input.type = masked ? "text" : "password"
      toggle.replaceChildren(icon(masked ? "blind" : "eye"))
      toggle.title = t(masked ? "hide" : "show") + label
      toggle.setAttribute("aria-label", toggle.title)
    })
    const line = el("div", "secret-line", el("div", "keybox", icon("key"), input, toggle))
    if (row.keys.length > 1) line.append(square("close", t("remove") + label, () => {
      row.keys.splice(j, 1)
      updateRows()
    }))
    return el("div", "keyfield", line, error)
  }

  function source(row, i) {
    const id = row.vendor
    const spec = catalog[id]
    const label = name(id)
    const title = el("div", "source-name", mark(id), el("strong", "", label))
    const meta = el("span", "meta", t(spec.needsURL ? "requiredAddress" : spec.keyOptional ? "optional" : "required"))
    title.append(meta)
    const before = btn("quiet", "up", t("up"), () => move(i, i - 1))
    const after = btn("quiet", "down", t("down"), () => move(i, i + 1))
    before.disabled = i === 0
    after.disabled = i === rows.length - 1
    const addKey = btn("quiet", "plus", t("newKey"), () => {
      row.keys.push("")
      updateRows()
      const inputs = $("list").children[i].querySelectorAll(".keybox input")
      inputs[inputs.length - 1].focus()
    })
    const addInstance = btn("quiet", "plus", t("newInstance"), () => {
      rows.splice(i + 1, 0, { ...form.blank(id), expanded: true })
      updateRows()
      $("list").children[i + 1].querySelector(".url").focus()
    })
    const options = el("div", "advanced", addKey, addInstance, el("span", "spacer"), before, after)
    const base = el("input", "url")
    base.type = "text"
    base.spellcheck = false
    base.autocomplete = "off"
    base.autocapitalize = "none"
    base.dir = "ltr"
    base.setAttribute("aria-label", label + " · " + t("address"))
    base.placeholder = spec.needsURL ? "https://search.example.org" : t("useDefault")
    base.value = row.url
    base.oninput = () => { row.url = base.value; changed(); validate() }
    const urlError = el("div", "error")
    urlError.id = "address-" + i
    base.setAttribute("aria-describedby", urlError.id)
    guardPaste(base, () => { urlError.textContent = t("badPaste") })
    const addr = el("div", "address", el("label", "", t("address"), base), urlError, el("p", "warn"))
    const extra = square("down", "", () => { row.expanded = !row.expanded; expand() })
    function expand() {
      options.hidden = !row.expanded
      addr.hidden = !(row.expanded || row.url || spec.needsURL)
      extra.setAttribute("aria-expanded", String(!!row.expanded))
      extra.title = t(row.expanded ? "fold" : "expand") + " · " + label
      extra.setAttribute("aria-label", extra.title)
    }
    expand()
    const remove = square("trash", t("remove") + label, () => {
      rows.splice(i, 1)
      updateRows()
      const next = $("list").children[Math.min(i, rows.length - 1)]
      ;(next?.querySelector(".grip") || $("add")).focus({ preventScroll: true })
    })
    return el("article", "source",
      el("div", "source-top", grip(i, label), title, extra, remove),
      ...row.keys.map((_, j) => keyField(row, i, j)), addr, el("div", "row-error error"), options)
  }

  function hasPrivateValues() {
    return rows.some(r => r.keys.some(Boolean) || r.url)
  }
  function validate() {
    const { ok, errors, problem } = form.check(rows)
    errors.forEach((e, i) => {
      const card = $("list").children[i]
      card.classList.toggle("invalid", Boolean(e.keys || e.url || e.code))
      card.querySelectorAll(".keyfield").forEach((box, j) => {
        const code = e.keys?.[j]
        fieldStatus(box.querySelector("input"), box.querySelector(".error"), code ? t(code) : "")
      })
      const addr = card.querySelector(".address")
      fieldStatus(addr.querySelector("input"), addr.querySelector(".error"), e.url ? t(e.url) : "")
      addr.querySelector(".warn").textContent = rows[i].url && !e.url ?
        (/^http:/i.test(rows[i].url) ? t("insecure") + " " : "") + t("warning") : ""
      card.querySelector(".row-error").textContent = e.code ? t(e.code, e.previous) : ""
    })
    const secret = hasPrivateValues()
    const first = errors.findIndex(e => e.keys || e.url || e.code)
    const canFix = first >= 0 || problem === "tooFew"
    const fix = $("fix")
    fix.hidden = !canFix
    $("copy").hidden = canFix
    $("copy").disabled = !ok || copying
    $("copy-options").disabled = copying
    let message = ok ? "" : t(problem)
    if (first >= 0) {
      const e = errors[first]
      message = name(rows[first].vendor) + " · " + t(e.keys?.find(Boolean) || e.url || e.code, e.previous)
      fix.replaceChildren(t("fix", first + 1), icon("arrow"))
      fix.onclick = () => {
        const card = $("list").children[first]
        if (e.code && !rows[first].expanded) card.querySelector(".down").click()
        const input = card.querySelector('input[aria-invalid="true"]') || card.querySelector(".url")
        input.scrollIntoView({ block: "center" })
        input.focus({ preventScroll: true })
      }
    } else {
      fix.replaceChildren(icon("plus"), t("add"))
      fix.onclick = picker
    }
    $("status").classList.toggle("bad", !ok)
    note($("status"), t(ok ? "valid" : "invalid"), ok ? "check" : "info")
    $("mobile-status").textContent = ok ? t("valid") : first >= 0 ? t("sourceAt", first + 1) + " · " + t("invalid") : t(problem)
    $("jump").querySelector("span").textContent = canFix ? t(first >= 0 ? "resolve" : "add") : t("preview")
    $("masked").textContent = secret && ok ? t("masked") : ""
    $("preview").textContent = ok ? form.preview(rows) : message
    $("preview").classList.toggle("error", !ok)
    $("preview").classList.toggle("masked", secret && ok)
    $("copy-note").textContent = t(secret && ok ? "secret" : "noSecret")
  }

  function diagram() {
    const flow = $("flow")
    const n = rows.length
    const width = Math.min(strategy.width, n)
    const random = strategy.order === "random"
    flow.replaceChildren()
    $("flow-label").textContent = n ? [t(random ? "shuffled" : "first", width),
      ...(n > width ? [t("spare", n - width)] : []), t("wait", strategy.perSourceSeconds)].join(" · ") : t("emptyDraft")
    if (!n) { flow.append(icon("layers")); return }
    const art = svg("svg", { viewBox: "0 0 284 138", fill: "none", class: "wires" })
    flow.append(art)
    const count = Math.min(3, n)
    for (let i = 0; i < count; i++) {
      const y = 69 + (i - (count - 1) / 2) * (count === 2 ? 68 : 46)
      const standby = !random && i >= width
      const color = standby ? "var(--muted)" : "var(--blue)"
      const line = svg("path", {
        d: "M56 " + y + "H95C136 " + y + " 129 69 172 69H212",
        stroke: color, "stroke-width": 1.8, "stroke-dasharray": standby ? "4 5" : "none", opacity: standby ? 0.6 : 0.8,
      })
      art.append(line, svg("circle", { cx: 96, cy: y, r: 3.6, fill: color, stroke: "var(--paper)", "stroke-width": 1.4 }))
      const tile = el("div", "tile", i === 2 && n > 3 ? "+" + (n - 2) : mark(rows[i].vendor))
      tile.style.top = (y / 138 * 100) + "%"
      flow.append(tile)
    }
    art.append(svg("circle", { cx: 172, cy: 69, r: 4, fill: "var(--blue)", stroke: "var(--paper)", "stroke-width": 2 }))
    flow.append(el("div", "target", icon("search")))
  }

  function controls() {
    for (const key of ["listed", "random"]) {
      $(key).setAttribute("aria-pressed", String(key === strategy.order))
      $(key).onclick = () => setStrategy({ order: key })
    }
    const specs = [["width", "width", "sourcesUnit", Math.max(2, rows.length)], ["perSourceSeconds", "timeout", "seconds", 25]]
    for (const [key, label, unit, max] of specs) {
      const step = amount => {
        setStrategy({ [key]: strategy[key] + amount })
        const group = $(key)
        const active = group.querySelector(amount > 0 ? ".plus" : ".minus")
        ;(active.disabled ? group.querySelector("button:enabled") : active)?.focus({ preventScroll: true })
      }
      const minus = square("minus", t("less") + t(label), () => step(-1))
      const plus = square("plus", t("more") + t(label), () => step(1))
      minus.disabled = strategy[key] <= 1
      plus.disabled = strategy[key] >= max
      $(key).replaceChildren(minus, el("output", "", String(strategy[key]) + t(unit)), plus)
    }
    const different = form.settings(strategy) !== form.settings(defaults)
    $("json").textContent = form.settings(strategy)
    $("option-title").textContent = t(different ? "changedOptions" : "defaultOptions")
    $("options").classList.toggle("changed", different)
    $("reset").disabled = !different
    diagram()
    note($("source-note"), rows.length < 2 ? t("tooFew") : t(strategy.order === "random" ? "randomTip" : "sortTip"),
      rows.length < 2 ? "info" : strategy.order === "random" ? "shuffle" : "move")
    $("source-note").classList.toggle("bad", rows.length < 2)
  }
  function setStrategy(patch) {
    strategy = { ...strategy, ...patch }
    changed()
    controls()
    validate()
    $("options").open = form.settings(strategy) !== form.settings(defaults)
  }
  $("reset").onclick = () => setStrategy(defaults)
  $("jump").onclick = () => {
    if (!$("fix").hidden) return $("fix").click()
    $("result").scrollIntoView({ block: "start" })
  }
  new IntersectionObserver(([entry]) => {
    document.body.classList.toggle("preview-visible", entry.isIntersecting)
  }, { rootMargin: "0px 0px -85px 0px" }).observe($("result"))
  function draw() {
    $("count").textContent = String(rows.length)
    $("subtitle").textContent = t(sample ? "sample" : "intro")
    $("list").replaceChildren(...rows.map(source))
    if (!rows.length) $("list").append(btn("empty", "plus", t("add"), picker))
    controls()
    validate()
  }

  function manualCopy(value, sensitive) {
    const area = el("textarea", "")
    area.readOnly = true
    area.autocomplete = "off"
    area.setAttribute("aria-label", t("manual"))
    area.spellcheck = false
    const info = el("p", "", t("denied"))
    const show = () => {
      $("modal-body").replaceChildren(info, area)
      area.value = value
      area.focus()
      area.select()
    }
    const reveal = btn("outline", "eye", t("revealCopy"), show)
    dialog("manual", [el("p", "", t("secret")), reveal], [btn("primary", "", t("done"), close)], "manual")
    if (!sensitive) show()
  }
  async function copy(options) {
    if (copying || modal.open) return
    const value = options ? form.settings(strategy) : form.encode(rows)
    if (!value) return
    const sensitive = !options && hasPrivateValues()
    const current = revision
    const id = options ? "copy-options" : "copy"
    copying = true
    resetCopies()
    $("copy").disabled = $("copy-options").disabled = true
    $("copy-note").textContent = t(hasPrivateValues() ? "secret" : "noSecret")
    try {
      // A sandboxed Magpie frame cannot access the browser clipboard.
      // Use the documented user-gesture bridge only from this click.
      if (bridge?.copy) {
        if (!(await bridge.copy(value))?.ok) throw new Error()
      } else if (window.parent === window && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
      } else throw new Error()
      if (current !== revision) return
      buttonLabel(id, "check", "copied")
      $(options ? "option-note" : "copy-note").textContent = t(options ? "copiedOptions" : sensitive ? "copiedSecret" : "copiedMix")
    } catch {
      if (current === revision && !modal.open && !document.hidden && bridge?.visible !== false) manualCopy(value, sensitive)
    } finally {
      copying = false
      $("copy").disabled = !form.check(rows).ok
      $("copy-options").disabled = false
    }
  }
  $("copy").onclick = () => copy(false)
  $("copy-options").onclick = () => copy(true)
  function conceal() {
    document.querySelectorAll(".keybox input[type=text]").forEach(input => input.nextElementSibling.click())
    if (modal.open && (modal.classList.contains("manual") || modal.classList.contains("import"))) close()
  }
  function switchLanguage(en) {
    language = en ? 1 : 0
    $("guide").setAttribute("aria-label", t("guide"))
    resetCopies()
    document.documentElement.lang = en ? "en" : "zh-CN"
    document.title = "Search Mix · " + t("title")
    document.querySelectorAll("[data-t]").forEach(n => { n.textContent = t(n.dataset.t) })
    $("close").setAttribute("aria-label", t("close"))
    draw()
  }
  $("language").onclick = () => { userLanguage = true; switchLanguage(!language) }
  const theme = data => {
    if (!userLanguage && data?.lang) {
      const en = !data.lang.startsWith("zh")
      if (en !== Boolean(language)) { if (modal.open) close(); switchLanguage(en) }
    }
  }
  document.querySelectorAll("[data-icon]").forEach(n => n.replaceWith(icon(n.dataset.icon)))
  if (!bridge) {
    const dark = matchMedia("(prefers-color-scheme: dark)")
    const paint = () => { document.documentElement.dataset.theme = dark.matches ? "dark" : "light" }
    dark.addEventListener("change", paint)
    paint()
  }
  switchLanguage(false)
  bridge?.ready?.then(theme).catch(() => {})
  bridge?.onTheme?.(theme)
  bridge?.onVisibility?.(shown => { if (!shown) conceal() })
  document.addEventListener("visibilitychange", () => { if (document.hidden) conceal() })
  window.addEventListener("pagehide", () => {
    conceal()
    if (modal.open) close()
    updateRows([])
  })
})()
