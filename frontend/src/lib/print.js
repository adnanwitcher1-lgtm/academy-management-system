// Print the page on A4 landscape (the browser's default is portrait). The rule is removed again after printing.
export function printLandscape() {
  const style = document.createElement("style");
  style.textContent = "@page { size: A4 landscape; margin: 8mm; }";
  document.body.appendChild(style);
  const done = () => {
    style.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}
