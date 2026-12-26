const themeButton = document.getElementById("theme");
const sun = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.500 17.500 19 19M19 5l-1.5 1.5M6.500 17.500 5 19"/></svg>';
const moon = '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.500 4 8 8 0 1 0 20 14.500z"/></svg>';
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeButton.innerHTML = theme === "dark" ? sun : moon;
}
themeButton.onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  setTheme(next);
  try { localStorage.setItem("theme", next); } catch {}
};
setTheme(document.documentElement.dataset.theme);
