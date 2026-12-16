import { el } from "./util.js";

// Native mobile select controls cannot wrap a long repository name.
export function programField(programs) {
  const select = el("select", { id: "nc-program", "aria-describedby": "nc-repo nc-rule" },
    programs.map(p => el("option", { value: p.program }, p.program)));
  const repo = el("p", { class: "program-source", id: "nc-repo" });
  const rule = el("p", { class: "rule", id: "nc-rule" });
  const current = () => programs.find(p => p.program === select.value);
  const describe = () => {
    const p = current();
    repo.textContent = p?.repo ? "Repository: " + p.repo : "";
    rule.textContent = p?.rule ?? "";
  };
  select.addEventListener("input", describe);
  select.addEventListener("change", describe);
  describe();
  return { select, repo, rule, current };
}
