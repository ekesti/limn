#let cfg = (font: "Mono", line-height: 1.5em)
#{
  show: template
  let val = cfg.line-height + obj.in + items.at(0, ..rest)
}
