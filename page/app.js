// Draws the page. The draft is edited here and saved to the plugin's options
// with Save, all at once: each save has magpie start its plugins again. A key
// saved before is never shown, only that there is one.
(() => {
  "use strict"
  const { mixCatalog: catalog, mixLogos: logos, mixStrings: words, mixModel: model } = globalThis
  const app = document.getElementById("app")
  const calm = matchMedia("(prefers-reduced-motion: reduce)")

  let lang = 1
  let saved // the draft as magpie has it
  let draft
  let saving = false
  let trouble = ""
  let done = 0
  const views = new Map() // row → its element and update()

  // ---- words ----------------------------------------------------------------

  const t = (key, vars = {}) => words[key][lang].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "")
  const joined = (names) => names.length < 2 ? names.join() : names.slice(0, -1).join(t("comma")) + t("and") + names.at(-1)
  const nameOf = (id) => (lang === 0 && catalog[id].zh) || catalog[id].name.replace(/ \(.*\)$/, "")
  const namesOf = (rows) => rows.map((r) => nameOf(r.api))
  const say = (text) => { document.getElementById("say").textContent = text }

  // spoken puts {names} into a sentence as "A, B and C", each name in bold
  function spoken(key, vars) {
    const out = []
    for (const part of words[key][lang].split(/(\{\w+\})/)) {
      const v = /^\{\w+\}$/.test(part) ? vars[part.slice(1, -1)] : part
      if (!Array.isArray(v)) out.push(String(v))
      else v.forEach((name, i) => out.push(i === 0 ? "" : i === v.length - 1 ? t("and") : t("comma"), h("b", {}, name)))
    }
    return out
  }

  // ---- elements ---------------------------------------------------------------

  function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) {
      if (typeof v === "function") n.addEventListener(k, v)
      else if (v === true) n.setAttribute(k, "")
      else if (v !== false && v != null) n.setAttribute(k, v)
    }
    n.append(...kids.flat().filter((x) => x != null && x !== false))
    return n
  }
  const button = (cls, click, ...kids) => h("button", { type: "button", class: cls, click }, ...kids)

  const PATHS = {
    plus: "M8 3.5v9M3.5 8h9",
    close: "M4.5 4.5l7 7M11.5 4.5l-7 7",
    tune: "M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5M9.5 3.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6ZM6.5 9.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6Z",
    key: "M10.3 2.7a3 3 0 1 1-2.1 5.1L4 12H2.5v-1.8l4.9-4.6a3 3 0 0 1 2.9-2.9ZM10.9 5.1h.01",
    find: "M7 2.8a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4ZM10.2 10.2l3 3",
    check: "m3.5 8.4 3 3 6-6.6",
    chevron: "m6 3.8 4.2 4.2L6 12.2",
  }
  function svg(inner, size, box = 16) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    s.setAttribute("viewBox", `0 0 ${box} ${box}`)
    s.setAttribute("width", size)
    s.setAttribute("height", size)
    s.setAttribute("aria-hidden", "true")
    s.innerHTML = inner // from this file and logos.js only
    return s
  }
  const icon = (name, size = 14) => svg(`<path d="${PATHS[name]}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`, size)
  const grips = () => svg("<g fill=\"currentColor\">" + [4, 8, 12].map((y) => `<circle cx="6" cy="${y}" r="1.1"/><circle cx="10" cy="${y}" r="1.1"/>`).join("") + "</g>", 14)

  function tile(id) {
    const box = h("span", { class: "tile", "aria-hidden": "true" })
    if (logos[id]) {
      const logo = svg(logos[id], 16, 24)
      logo.setAttribute("fill", "currentColor")
      box.append(logo)
    } else box.textContent = catalog[id].name[0]
    return box
  }

  // seg is a choice of a few: [[value, words]…]. A radio group, as it reads
  // and as the arrow keys move in it.
  function seg(label, choices, value, pick) {
    const thumb = h("i")
    const box = h("div", { class: "seg", role: "radiogroup", "aria-label": label }, thumb)
    const place = () => {
      const on = box.querySelector('[aria-checked="true"]')
      if (!on || !on.offsetWidth) return
      thumb.style.width = on.offsetWidth + "px"
      thumb.style.transform = `translateX(${on.offsetLeft}px)`
    }
    const set = (v) => {
      for (const b of box.querySelectorAll("button")) {
        const on = b.value === String(v)
        b.setAttribute("aria-checked", String(on))
        b.tabIndex = on ? 0 : -1
      }
      place()
    }
    choices.forEach(([v, text], i) => {
      const b = h("button", { type: "button", role: "radio", value: v }, text)
      b.addEventListener("click", () => { set(v); pick(v) })
      b.addEventListener("keydown", (e) => {
        const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
        if (!by) return
        e.preventDefault()
        const next = box.querySelectorAll("button")[(i + by + choices.length) % choices.length]
        next.focus()
        next.click()
      })
      box.append(b)
    })
    set(value)
    new ResizeObserver(() => { place(); requestAnimationFrame(() => box.classList.add("live")) }).observe(box)
    return box
  }

  // ---- moving rows --------------------------------------------------------------

  // glide runs change(), then has everything in list that moved slide from
  // where it was, and what is new fade in
  function glide(list, change, except) {
    const was = new Map([...list.children].map((e) => [e, e.getBoundingClientRect().top]))
    change()
    if (calm.matches) return
    for (const e of list.children) {
      if (e === except) continue
      for (const a of e.getAnimations()) if (a.id === "glide") a.cancel()
      const from = was.get(e)
      const to = e.getBoundingClientRect().top
      const frames = from === undefined ? [{ opacity: 0 }, { opacity: 1 }] : Math.abs(from - to) > 1 ? [{ transform: `translateY(${from - to}px)` }, { transform: "none" }] : null
      if (frames) e.animate(frames, { id: "glide", duration: 220, easing: "cubic-bezier(.23, 1, .32, 1)" })
    }
  }

  function move(row, to) {
    const from = draft.rows.indexOf(row)
    if (to < 0 || to >= draft.rows.length || to === from) return
    draft.rows.splice(to, 0, ...draft.rows.splice(from, 1))
    glide(parts.list, () => arrange())
    changed()
    views.get(row).grip.focus({ preventScroll: true })
    say(t("moved", { name: nameOf(row.api), n: to + 1 }))
  }

  // hold: a row dragged by its grip follows the pointer, the others making room
  function hold(row, e) {
    if (e.button || !e.isPrimary || draft.rows.length < 2) return
    const { el, grip } = views.get(row)
    const { list } = parts
    const dy = e.clientY - el.getBoundingClientRect().top
    let y = e.clientY
    let frame
    grip.setPointerCapture(e.pointerId)
    el.classList.add("held")
    const follow = () => {
      if (y < 40) scrollBy(0, -8)
      else if (y > innerHeight - 60) scrollBy(0, 8)
      const top = Math.min(Math.max(y - dy - list.getBoundingClientRect().top, -6), list.offsetHeight - el.offsetHeight + 6)
      const middle = top + el.offsetHeight / 2
      const others = draft.rows.filter((r) => r !== row)
      const to = others.filter((r) => { const o = views.get(r).el; return o.offsetTop + o.offsetHeight / 2 < middle }).length
      if (to !== draft.rows.indexOf(row)) {
        draft.rows = [...others.slice(0, to), row, ...others.slice(to)]
        glide(list, () => arrange(el), el)
        plan()
      }
      el.style.transform = `translateY(${top - el.offsetTop}px)`
      frame = requestAnimationFrame(follow)
    }
    const drop = () => {
      cancelAnimationFrame(frame)
      grip.removeEventListener("pointermove", track)
      const from = el.getBoundingClientRect().top
      el.style.transform = ""
      el.classList.remove("held")
      const by = from - el.getBoundingClientRect().top
      if (!calm.matches && Math.abs(by) > 1) el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { id: "glide", duration: 180, easing: "cubic-bezier(.23, 1, .32, 1)" })
      changed()
    }
    const track = (m) => { y = m.clientY }
    grip.addEventListener("pointermove", track)
    grip.addEventListener("lostpointercapture", drop, { once: true })
    follow()
  }

  // ---- a source -------------------------------------------------------------------

  function rowView(row) {
    const { api } = row
    const spec = catalog[api]
    const name = nameOf(api)
    const grip = h("button", { type: "button", class: "grip", pointerdown: (e) => hold(row, e) }, grips())
    grip.addEventListener("keydown", (e) => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]
      if (!by) return
      e.preventDefault()
      move(row, draft.rows.indexOf(row) + by)
    })
    const num = h("span", { class: "num", "aria-hidden": "true" })
    const host = h("span", { class: "host" })
    const tag = button("tag", () => open(true, true))
    const gear = h("button", { type: "button", class: "ib", title: t("settings", { name }), "aria-label": t("settings", { name }), "aria-expanded": "false", click: () => open(!el.classList.contains("open")) }, icon("tune", 15))
    const off = h("button", { type: "button", class: "ib", title: t("remove", { name }), "aria-label": t("remove", { name }), click: () => remove(row) }, icon("close", 15))

    const id = Math.random().toString(36).slice(2, 8)
    const key = h("input", {
      id: "key-" + id, type: "password", autocomplete: "off", autocapitalize: "none", spellcheck: "false", dir: "ltr",
      input: () => {
        const mix = model.pasted(key.value)
        if (mix) return spread(mix)
        row.typed = key.value
        changed()
      },
      paste: (e) => {
        const several = model.lines(e.clipboardData?.getData("text") ?? "")
        if (!several) return
        e.preventDefault()
        key.setRangeText(several, key.selectionStart, key.selectionEnd, "end")
        key.dispatchEvent(new Event("input"))
      },
    })
    key.value = row.typed ?? ""
    const keyNote = h("small")
    const keyHint = h("small")
    const clear = button("text", () => {
      row.typed = key.value = ""
      changed()
      key.focus({ preventScroll: true })
    }, t("clearKey"))
    const url = h("input", {
      id: "url-" + id, type: "text", inputmode: "url", autocomplete: "off", autocapitalize: "none", spellcheck: "false", dir: "ltr",
      placeholder: spec.base || "https://search.example.com",
      input: () => { row.url = url.value; changed() },
    })
    url.value = row.url
    const fields = h("div", { class: "fields" },
      h("label", { for: "key-" + id }, t(spec.keyOptional ? "keyMay" : "key")), h("div", {}, h("div", { class: "with" }, key, clear), keyNote, keyHint),
      h("label", { for: "url-" + id }, t("address")),
      h("div", {}, url, h("small", {}, spec.needsURL ? t("needsURL") : `${t("addressDefault")}${lang ? ". " : "。"}${t("addressHint")}`)))
    fields.append(button("text", () => {
      const next = { api, url: "" }
      draft.rows.splice(draft.rows.indexOf(row) + 1, 0, next)
      glide(parts.list, () => arrange())
      changed()
      views.get(next).open(true, false)
    }, icon("plus", 12), t("another", { name })))

    const err = h("p", { class: "err", role: "alert" })
    const el = h("li", { class: "src" },
      h("div", { class: "line" }, grip, num, tile(api), h("div", { class: "who" }, h("span", { class: "name" }, name), host), tag, gear, off),
      h("div", { class: "more" }, h("div", { class: "more-in" }, fields)), err)

    function open(on, toKey = !spec.needsURL) {
      el.classList.toggle("open", on)
      gear.setAttribute("aria-expanded", String(on))
      if (on) (toKey ? key : url).focus({ preventScroll: true })
    }
    function update(i, wrong, spare) {
      num.textContent = i + 1
      grip.setAttribute("aria-label", t("grip", { name, n: i + 1 }))
      grip.title = t("grip", { name, n: i + 1 })
      el.classList.toggle("spare", spare)
      const at = model.address(row.url)
      host.textContent = at ? new URL(at).host : ""
      const n = model.keysOf(row, draft.keys).length
      const has = n > 0
      const state = n > 1 ? "keysSet" : has ? "keySet" : spec.keyOptional ? "free" : "keyMissing"
      tag.classList.toggle("todo", state === "keyMissing")
      tag.replaceChildren(...(state === "free" ? [] : [icon("key", 13)]), h("span", {}, t(state, { n })))
      tag.setAttribute("aria-label", `${name}: ${t(state, { n })}`)
      if (key.value !== (row.typed ?? "")) key.value = row.typed ?? "" // saved since, or from a key field pasted whole
      key.placeholder = has ? t("keyKept") : ""
      clear.hidden = !has
      keyNote.textContent = state === "keyMissing" ? t("keyElsewhere") : state === "free" ? t("note_" + api) : ""
      keyNote.hidden = has
      keyHint.textContent = t("keyHint", { to: at ? new URL(at).host : name })
      url.setAttribute("aria-invalid", String(Boolean(wrong)))
      // an address still to be typed is asked for, not told off
      err.textContent = wrong && !(wrong === "needsURL" && el.classList.contains("open") && !url.value) ? t(wrong) : ""
    }
    return { el, grip, open, update }
  }

  // spread gives each source its key from a whole key field pasted for one,
  // adding those that aren't there
  function spread(mix) {
    for (const { api, url, key } of mix) {
      const id = model.idOf({ api, url })
      let row = draft.rows.find((r) => model.idOf(r) === id)
      if (!row) draft.rows.push(row = { api, url })
      if (key) row.typed = key
      const view = views.get(row)
      if (view) view.open(false)
    }
    glide(parts.list, () => arrange())
    changed()
    say(t("spread", { n: mix.length }))
  }

  function remove(row) {
    const i = draft.rows.indexOf(row)
    draft.rows.splice(i, 1)
    views.delete(row)
    say(t("removed", { name: nameOf(row.api) }))
    if (!draft.rows.length) return draw()
    glide(parts.list, () => arrange())
    changed()
    views.get(draft.rows[Math.min(i, draft.rows.length - 1)]).grip.focus({ preventScroll: true })
  }

  // clear takes every source and its key off the page. Like any other change it
  // is kept only once saved, and Undo brings them back.
  function clear() {
    draft = model.blank()
    draw()
    parts.adder.focus({ preventScroll: true })
    say(t("cleared"))
  }

  function add(api) {
    const row = { api, url: "" }
    const first = !draft.rows.length
    draft.rows.push(row)
    say(t("added", { name: nameOf(api) }))
    if (first) draw()
    else {
      glide(parts.list, () => arrange())
      changed()
    }
    if (catalog[api].needsURL) views.get(row).open(true)
  }

  // standBy adds sources that need no key, to take the place of one that can't answer
  function standBy(ids) {
    const added = model.standBy(draft, ids)
    glide(parts.list, () => arrange())
    changed()
    views.get(added[0]).grip.focus({ preventScroll: true })
    say(t("added", { name: joined(ids.map(nameOf)) }))
  }

  // arrange puts the rows in the draft's order, the line between those asked
  // first and those standing by after the last asked. The row held by the
  // pointer, or with the focus, stays where it is and the others are put around
  // it: taken out of the page, it would lose both.
  function arrange(held) {
    const { list, split } = parts
    const { random, first, spare } = model.plan(draft)
    const want = draft.rows.map((row) => {
      if (!views.has(row)) views.set(row, rowView(row))
      return views.get(row).el
    })
    if (spare.length && !random) want.splice(first.length, 0, split)
    for (const e of [...list.children]) if (!want.includes(e)) e.remove()
    if (want.some((e, i) => list.children[i] !== e)) {
      const stay = held ?? want.find((e) => e.contains(document.activeElement))
      const at = want.indexOf(stay)
      if (at < 0) list.append(...want)
      else {
        stay.before(...want.slice(0, at))
        stay.after(...want.slice(at + 1))
      }
    }
    const { wrong } = model.check(draft.rows)
    draft.rows.forEach((row, i) => views.get(row).update(i, wrong[i], !random && i >= first.length))
  }

  // ---- the list to add from --------------------------------------------------------

  // The page is drawn anew when its first source comes or its last goes, and the
  // list with it. It takes two at least, so the list opens again as it was: was.
  let shut // closes the open one
  function picker(anchor, was) {
    if (shut) return shut()
    const find = h("input", { type: "search", placeholder: t("find"), "aria-label": t("find"), autocomplete: "off", spellcheck: "false", role: "combobox", "aria-expanded": "true", "aria-controls": "opts" })
    const opts = h("div", { class: "opts", id: "opts", role: "listbox", "aria-multiselectable": "true" })
    const pop = h("div", { class: was ? "pop still" : "pop" }, h("div", { class: "find" }, icon("find", 14), find), opts)
    let at = -1

    const has = (id) => draft.rows.some((r) => r.api === id)
    const shown = () => [...opts.querySelectorAll(".opt")]
    const point = (i, scroll) => {
      const all = shown()
      at = all.length ? (i + all.length) % all.length : -1
      all.forEach((o, n) => o.classList.toggle("at", n === at))
      find.setAttribute("aria-activedescendant", all[at]?.id ?? "")
      if (scroll) all[at]?.scrollIntoView({ block: "nearest" })
    }
    function option(id) {
      const spec = catalog[id]
      const o = h("button", { type: "button", class: "opt", id: "opt-" + id, role: "option", tabindex: "-1", "aria-selected": String(has(id)) },
        tile(id), h("span", {}, nameOf(id)), spec.needsURL && h("small", {}, t("needsAddress")), h("span", { class: "tick" }, icon("check", 14)))
      o.addEventListener("pointermove", () => point(shown().indexOf(o)))
      o.addEventListener("click", () => {
        const now = { q: find.value, at: shown().indexOf(o), top: opts.scrollTop }
        if (has(id)) for (const r of draft.rows.filter((r) => r.api === id)) remove(r)
        else add(id)
        if (!pop.isConnected) return picker(parts.adder, now)
        o.setAttribute("aria-selected", String(has(id)))
        find.focus({ preventScroll: true })
      })
      return o
    }
    function fill() {
      const q = find.value.trim().toLowerCase()
      const ids = Object.keys(catalog).filter((id) => [id, catalog[id].name, catalog[id].zh ?? ""].some((s) => s.toLowerCase().includes(q)))
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b), lang ? "en" : "zh"))
      opts.replaceChildren(...[["groupFree", ids.filter((id) => catalog[id].keyOptional)], ["groupKeyed", ids.filter((id) => !catalog[id].keyOptional)]]
        .flatMap(([head, group]) => (group.length ? [h("h3", {}, t(head)), ...group.map(option)] : [])))
      if (!ids.length) opts.append(h("p", { class: "nothing" }, t("noneFound", { q: find.value.trim() })))
      opts.scrollTop = 0
      point(q ? 0 : -1)
    }
    const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) shut() }
    shut = (focus) => {
      shut = undefined
      pop.remove()
      anchor.setAttribute("aria-expanded", "false")
      document.removeEventListener("pointerdown", outside)
      if (focus) anchor.focus({ preventScroll: true })
    }
    find.addEventListener("input", fill)
    pop.addEventListener("keydown", (e) => {
      if (e.isComposing) return
      if (e.key === "Escape") shut(true)
      else if (e.key === "ArrowDown") point(at + 1, true)
      else if (e.key === "ArrowUp") point(at < 0 ? -1 : at - 1, true)
      else if (e.key === "Enter") shown()[at]?.click()
      else return
      e.preventDefault()
      e.stopPropagation()
    })
    document.addEventListener("pointerdown", outside)
    anchor.setAttribute("aria-expanded", "true")
    anchor.after(pop)
    pop.style.setProperty("--room", `${Math.max(220, innerHeight - pop.getBoundingClientRect().top - 12)}px`)
    if (was) find.value = was.q
    fill()
    if (was) {
      point(was.at)
      opts.scrollTop = was.top
    }
    find.focus({ preventScroll: true })
  }

  // ---- saving -------------------------------------------------------------------------

  const dirty = () => !model.same(saved, draft)

  async function save() {
    if (!dirty()) return true
    if (saving || !model.check(draft.rows).ok) return false
    saving = true
    trouble = ""
    bar()
    const next = structuredClone(draft)
    const sent = draft.rows.map((row) => [row, row.typed])
    try {
      // as magpie has them now: another window may have changed one
      const options = model.write(next, await magpie.options.get())
      await magpie.options.set(options).catch(async (e) => {
        if (!/once a second/.test(e?.message)) throw e
        await new Promise((ok) => setTimeout(ok, 1100))
        return magpie.options.set(options)
      })
      saved = { ...model.read(options), unknown: 0 }
      draft.unknown = 0
      draft.keys = structuredClone(saved.keys)
      for (const [row, typed] of sent) if (row.typed === typed) delete row.typed
      done = Date.now()
      say(t("saved"))
      setTimeout(bar, 2300)
    } catch (e) {
      trouble = t("failed", { why: String(e?.message ?? e) })
    } finally {
      saving = false
    }
    changed()
    return !trouble
  }

  function undo() {
    draft = structuredClone(saved)
    views.clear()
    trouble = ""
    draw()
  }

  function bar() {
    const box = parts.bar
    const on = dirty()
    const { ok, few } = model.check(draft.rows)
    const flash = !on && Date.now() - done < 2200
    box.classList.toggle("off", !on && !saving && !flash && !trouble)
    box.classList.toggle("done", flash)
    box.classList.toggle("bad", Boolean(trouble) || (on && !ok && !few))
    if (flash) return box.replaceChildren(h("p", {}, icon("check", 14), t("saved")))
    if (!on && !saving && !trouble) return // sliding away as it was
    const text = trouble || (few ? t("few") : !ok ? t("fix") : !draft.rows.length ? t("clearing") : t("dirty"))
    const go = button("text go", save, t(saving ? "saving" : "save"))
    const back = button("text", undo, t("undo"))
    go.disabled = !ok || saving
    back.disabled = saving
    const held = box.contains(document.activeElement)
    box.replaceChildren(h("p", {}, text), back, go)
    if (held && !go.disabled) go.focus({ preventScroll: true })
  }

  // ---- the page ----------------------------------------------------------------------------

  const parts = {}

  function plan() {
    const { random, first, spare } = model.plan(draft)
    const vars = { first: namesOf(first), spare: namesOf(spare), n: first.length, s: draft.seconds }
    const key = random ? "planRandom" : !spare.length ? "planAll" : first.length === 1 ? "planOne" : spare.length === 1 ? "planSome" : "planSpares"
    parts.plan.hidden = draft.rows.length < 2
    parts.plan.replaceChildren(...spoken(key, vars))
    const free = model.free(draft)
    parts.spare.hidden = !free.length
    parts.spare.replaceChildren(...(free.length ? [h("span", {}, t("noSpare")), button("text pill", () => standBy(free), icon("plus", 12), t("addFree", { names: joined(free.map(nameOf)) }))] : []))
    const lacking = [...new Set(namesOf(model.lacking(draft)))]
    parts.lack.hidden = !lacking.length
    parts.lack.replaceChildren(h("span", { class: "dot" }), h("span", {}, ...spoken("lacking", { names: lacking })))
  }

  function choices() {
    const most = Math.max(2, draft.rows.length)
    const shown = Math.min(draft.width, most)
    const widths = [...new Set([1, 2, 3, 4, 5, shown])].filter((n) => n <= most).sort((a, b) => a - b)
    if (parts.width.dataset.of !== widths.join()) {
      parts.width.dataset.of = widths.join()
      parts.width.replaceChildren(seg(t("width"), widths.map((n) => [n, t("widthUnit", { n })]), shown, (n) => {
        draft.width = n
        glide(parts.list, () => arrange())
        changed()
      }))
    }
  }

  // changed: the draft is another one, so all that is said of it is said anew
  function changed() {
    done = dirty() ? 0 : done
    arrange()
    plan()
    choices()
    bar()
  }

  const row = (key, tool) => h("div", { class: "row pick" }, h("div", { class: "who" }, h("b", {}, t(key)), h("small", {}, t(key + "Hint"))), tool)
  const fold = (key, ...kids) => h("details", { class: "help" }, h("summary", {}, icon("chevron", 12), t(key)), ...kids)
  const told = (key, ...ways) => h("div", { class: "row" }, h("div", { class: "who" }, h("b", {}, t(key)), h("small", {}, t(key + "Hint")), ways.length > 0 && h("ul", {}, ...ways.map((way) => h("li", {}, t(way))))))
  const head = (key, ...tools) => h("div", { class: "head" }, h("span", { class: "label" }, t(key)), ...tools)

  function start(ids) {
    draft.rows = ids.map((api) => ({ api, url: "" }))
    draw()
  }
  // preset is one of model.MIXES. Its words are read off it, so another mix is
  // put there alone.
  function preset(ids) {
    const [one, two, ...spares] = ids.map(nameOf)
    const keyed = ids.filter((id) => !catalog[id].keyOptional).map(nameOf)
    const hint = [keyed.length ? t("presetKeyed", { names: joined(keyed) }) : t("presetFree"), spares.length && t("presetSpare", { names: joined(spares) })]
    return button("preset", () => start(ids), h("span", { class: "logos" }, ...ids.map(tile)), h("b", {}, `${one} + ${two}`), h("small", {}, hint.filter(Boolean).join(lang ? ". " : "。")))
  }

  function draw() {
    shut?.()
    const adder = parts.adder = h("button", { type: "button", class: "text", "aria-haspopup": "listbox", "aria-expanded": "false", click: () => picker(adder) }, icon("plus", 13), t("add"))
    parts.list = h("ul", { class: "list srcs" })
    parts.split = h("li", { class: "split", "aria-hidden": "true" }, t("standby"))
    parts.plan = h("p", { class: "plan" })
    parts.spare = h("p", { class: "plan offer" })
    parts.width = h("div")
    parts.lack = h("p", { class: "plan lack" })
    parts.bar = h("div", { class: "bar off", role: "group" })
    views.clear()

    const help = fold("help", h("ol", {}, ...["help1", "help2", "help3", "help4"].map((k) => h("li", {}, t(k)))))
    if (!draft.rows.length) {
      app.replaceChildren(head("sources", adder),
        h("div", { class: "list empty" }, h("h2", {}, t("emptyTitle")), h("p", {}, t("emptyHint")),
          h("div", { class: "presets" }, ...model.MIXES.map(preset))),
        help, parts.bar)
      return bar()
    }
    const seconds = [...new Set([5, 10, 15, 20, draft.seconds])].sort((a, b) => a - b)
    app.replaceChildren(
      head("sources", button("text quiet", clear, t("clear")), adder), parts.list, parts.plan, parts.spare, parts.lack,
      ...(draft.unknown ? [h("p", { class: "plan" }, t("unknown", { n: draft.unknown }))] : []),
      head("turnOn"),
      h("div", { class: "list" }, told("addOnce"), told("others", "asFirst", "asTogether"), told("twoSides")),
      head("how"),
      h("div", { class: "list" },
        row("width", parts.width),
        row("order", seg(t("order"), [["listed", t("listed")], ["random", t("random")]], draft.order, (v) => {
          draft.order = v
          glide(parts.list, () => arrange())
          changed()
        })),
        row("seconds", seg(t("seconds"), seconds.map((n) => [n, t("secondsUnit", { n })]), draft.seconds, (n) => {
          draft.seconds = n
          changed()
        }))),
      help, fold("removing", h("p", {}, t("removingHint"))), parts.bar)
    changed()
  }

  function speak(theme) {
    const next = String(theme?.lang ?? "en").startsWith("zh") ? 0 : 1
    document.documentElement.lang = next ? "en" : "zh"
    if (next === lang) return false
    lang = next
    return true
  }

  addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault()
      save()
    }
  })

  const magpie = globalThis.magpie
  if (!magpie) {
    speak({ lang: navigator.language })
    app.append(h("p", { class: "plan" }, t("noHost")))
    return
  }
  magpie.ready.then(async (theme) => {
    speak(theme)
    saved = model.read(await magpie.options.get())
    draft = structuredClone(saved)
    draw()
    magpie.onTheme((next) => { if (speak(next)) draw() })
  }).catch((e) => app.replaceChildren(h("p", { class: "plan" }, String(e?.message ?? e))))
})()
