// All artwork is local. Nothing is fetched from a vendor, including favicons.
globalThis.mixArt = (() => {
  const paths = {
    shield: "M12 3 4.5 6v5c0 5 3.6 8.5 7.5 10 3.9-1.5 7.5-5 7.5-10V6z M8.8 11.8l2.2 2.3 4.6-5",
    help: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9.4 9a2.6 2.6 0 1 1 4.2 2.2C12.4 12 12 12.3 12 13.6 M12 16.6v.1",
    globe: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M3 12h18 M12 3c5.4 4 5.4 14 0 18-5.4-4-5.4-14 0-18",
    erase: "M9 20 3.8 14.8a2 2 0 0 1 0-2.8l9-9a2 2 0 0 1 2.8 0l5.2 5.2a2 2 0 0 1 0 2.8l-9 9H9zm-2.1-11 8 8m-4 3h10",
    import: "M12 3v12m-5-5 5 5 5-5 M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
    layers: "m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5",
    plus: "M5 12h14M12 5v14", minus: "M5 12h14",
    tune: "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
    reset: "M4 10a8 8 0 1 1 1.5 7M4 4v6h6",
    list: "M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1",
    shuffle: "M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1.5 4.5-3.5M14 9.5c1.5-2.5 2.5-3.5 4-3.5h3m-3-3 3 3-3 3",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
    flow: "M7 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M7 5c6 0 3 7 10 7M7 19c6 0 3-7 10-7 M7 19a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M22 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
    copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-1-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 1",
    down: "m6 9 6 6 6-6", up: "m6 15 6-6 6 6",
    book: "M12 6C8 3 5 4 2 4.5v14C5 18 8 17 12 20c4-3 7-2 10-1.5v-14C19 4 16 3 12 6v14",
    arrow: "M4 12h16m-5-5 5 5-5 5", close: "m6 6 12 12M6 18 18 6",
    trash: "M3 6h18M9 6V3h6v3M5.5 6l1 13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7",
    key: "M20 4a5.5 5.5 0 0 1-6.7 8.6l-3 3H8v2.5H5.5V21H2v-4l9.4-9.4A5.5 5.5 0 0 1 20 4zM17 7h.3",
    eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    blind: "m3 3 18 18M9.5 5.3 12 5c6.4 0 10 7 10 7l-2.7 3.4M6 6.8A17 17 0 0 0 2 12s3.6 7 10 7a10 10 0 0 0 5-1.5M9.8 9.8a3 3 0 0 0 4.4 4.4",
    grip: "M9 5v.1M15 5v.1M9 12v.1M15 12v.1M9 19v.1M15 19v.1",
    check: "m5 12 4.5 4.5L19 7", search: "M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5",
    info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5m0-9v.15",
    move: "m5 8 4-4 4 4M9 4v15m10-3-4 4-4-4m4 4V5",
  }
  function svg(tag, attrs) {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag)
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
    return n
  }
  function icon(key) {
    const g = svg("svg", { "aria-hidden": true, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
      "stroke-width": key === "grip" ? 3.5 : 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", class: "icon" })
    g.append(svg("path", { d: paths[key] }))
    return g
  }
  const glyphs = {
    you: [["M5 6l7 8v5", "#655AF8"], ["M19 6l-7 8", "#14b9aa"], ["M5 6l3 3.5", "#f75a85"]],
    parallel: [["M4 8h12M6 12h12M8 16h12", "currentColor"]],
    tavily: [["M4 6h16", "#408cff"], ["M12 6v13", "#fc9241"], ["M16 6h4", "#ef5377"]],
    exa: [["M5 6h14M5 12h10M5 18h14", "#3459ef"]],
    deepseek: [["M5 12c1-6 10-6 10 0s-9 6-10 0m10 0 4-5m-4 5 4 5", "#436cf5"]],
  }
  function badge(id, name) {
    const box = document.createElement("span")
    box.className = "badge"
    box.dataset.vendor = id
    box.setAttribute("aria-hidden", "true")
    if (glyphs[id]) {
      const logo = svg("svg", { viewBox: "0 0 24 24", fill: "none", "stroke-linecap": id === "parallel" ? "square" : "round", "stroke-width": id === "parallel" ? 2.2 : 4, "stroke-linejoin": "round" })
      for (const [d, stroke] of glyphs[id]) logo.append(svg("path", { d, stroke }))
      box.append(logo)
    } else {
      box.textContent = name.slice(0, 1)
      box.classList.add("tone-" + (id.charCodeAt(1) % 6))
    }
    return box
  }
  return { icon, badge, svg }
})()
