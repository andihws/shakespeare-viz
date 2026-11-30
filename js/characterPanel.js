// Side menu for choosing which characters are highlighted on the timeline,
// and in what color.
//
// Usage:
//   const panel = createCharacterPanel({ container: "#character-panel", onChange });
//   panel.setPlay(cast, colors);
//
// `cast`     - [{ id, name, count }] for one play, most bars first
// `colors`   - Map<id, color> holding only the highlighted characters. The panel
//              edits this map in place, then calls onChange().
// `onChange` - called after any selection or color change

function createCharacterPanel({ container, onChange = () => {} }) {
  const palette = d3.schemeTableau10;

  const root = d3.select(container).attr("class", "character-panel");

  const header = root.append("div").attr("class", "character-panel-header");
  header.append("span").attr("class", "character-panel-title").text("Characters");
  const clearButton = header.append("button")
    .attr("type", "button")
    .text("Clear");

  const list = root.append("div").attr("class", "character-panel-list");

  let currentColors = new Map();

  clearButton.on("click", () => {
    currentColors.clear();
    list.selectAll("input[type=checkbox]").property("checked", false);
    onChange();
  });

  return {
    setPlay(cast, colors) {
      currentColors = colors;
      list.selectAll("*").remove();

      cast.forEach((c, rank) => {
        // Show the chosen color, or a suggestion if the character is not highlighted.
        const suggested = colors.get(c.id) ?? palette[rank % palette.length];

        const row = list.append("label").attr("class", "character-row");

        const checkbox = row.append("input")
          .attr("type", "checkbox")
          .property("checked", colors.has(c.id));

        const picker = row.append("input")
          .attr("type", "color")
          .property("value", suggested);

        row.append("span").attr("class", "character-name").text(c.name);
        row.append("span").attr("class", "character-count").text(c.count);

        checkbox.on("change", function () {
          if (this.checked) colors.set(c.id, picker.property("value"));
          else colors.delete(c.id);
          onChange();
        });

        // Picking a color also highlights the character. "input" fires while dragging.
        picker.on("input", function () {
          colors.set(c.id, this.value);
          checkbox.property("checked", true);
          onChange();
        });
      });
    }
  };
}
