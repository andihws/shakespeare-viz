// Tooltip for examining bars in the play timeline.
//
// Usage:
//   const tooltip = createTimelineTooltip({ characters, chapters, colorFor });
//   selection.on("mouseenter", (event, d) => tooltip.show(event, d))
//            .on("mousemove",  event => tooltip.move(event))
//            .on("mouseleave", () => tooltip.hide());
//
// `characters` - rows from filtered_tables/characters ({ CharID, CharName, Description })
// `chapters`   - rows of { WorkID, Section, Chapter, Description } from filtered_tables/chapters
// `colorFor`   - function(CharID, WorkID, row) -> color for the speaker name
//
// All cleaning of speaker IDs, speech text and scene locations happens here,
// so callers only pass the raw paragraph row. Works for any play: CharIDs are
// unique across plays, and scenes are looked up by the row's WorkID.

function createTimelineTooltip({ characters, chapters, colorFor = () => "#333" }) {
  const MAX_LINES = 8;
  const OFFSET = 12;
  const STAGE_DIRECTION_ID = "xxx";

  // ---- Lookup tables -------------------------------------------------------

  const charById = new Map(
    characters.map(c => [String(c.CharID).trim().toLowerCase(), c])
  );

  const sceneByKey = new Map(
    chapters.map(c => [`${c.WorkID}.${+c.Section}.${+c.Chapter}`, decodeEntities(c.Description || "")])
  );

  // ---- Cleaning helpers ----------------------------------------------------

  // Decode HTML entities such as "&#8217;" without parsing the string as HTML.
  function decodeEntities(s) {
    const textarea = document.createElement("textarea");
    textarea.innerHTML = s;
    return textarea.value.trim();
  }

  function titleCase(s) {
    return s.replace(/\b\w/g, ch => ch.toUpperCase());
  }

  function cleanSpeaker(charId) {
    const id = String(charId ?? "").trim().toLowerCase();
    if (!id || id === STAGE_DIRECTION_ID) return { name: "Stage direction", role: "" };

    const c = charById.get(id);
    // Some names are missing ("?") in the data; fall back to the ID.
    const name = c && c.CharName && c.CharName !== "?" ? c.CharName : null;
    if (c) return { name: name || titleCase(id.replace(/-[a-z0-9]+$/, "")), role: (c.Description || "").trim() };

    // Unknown ID: drop the play suffix ("-rj") and make it readable.
    return { name: titleCase(id.replace(/-[a-z0-9]+$/, "")), role: "" };
  }

  // Turn raw PlainText into lines of segments: [{ text, direction }].
  // "[p]" separates lines; "[...]" marks stage directions, which may span lines.
  function cleanLines(text) {
    const rawLines = String(text ?? "").trim().split("[p]");
    const lines = [];
    let inDirection = false;

    rawLines.forEach(raw => {
      const segments = [];
      let buffer = "";
      const flush = () => {
        const t = buffer.replace(/\s+/g, " ").trim();
        if (t) segments.push({ text: t, direction: inDirection });
        buffer = "";
      };

      for (const ch of raw) {
        if (ch === "[") { flush(); inDirection = true; }
        else if (ch === "]") { flush(); inDirection = false; }
        else buffer += ch;
      }
      flush();

      if (segments.length) lines.push(segments);
    });

    return lines;
  }

  function formatLocation(workId, act, scene) {
    const a = +act, s = +scene;
    let label;
    if (a === 0) label = "Prologue";
    else if (s === 0) label = `Act ${a}, Prologue`;
    else label = `Act ${a}, Scene ${s}`;

    const place = sceneByKey.get(`${workId}.${a}.${s}`);
    return place ? `${label} · ${place}` : label;
  }

  // ---- DOM -----------------------------------------------------------------

  const tip = d3.select("body").append("div")
    .attr("class", "timeline-tooltip")
    .style("position", "absolute")
    .style("pointer-events", "none")
    .style("display", "none")
    .style("max-width", "320px")
    .style("padding", "8px 10px")
    .style("background", "#fff")
    .style("border", "1px solid #ccc")
    .style("border-radius", "4px")
    .style("box-shadow", "0 2px 6px rgba(0, 0, 0, 0.15)")
    .style("font", "12px/1.4 sans-serif")
    .style("color", "#222")
    .style("z-index", 10);

  // Built with .text() only: the play text never goes through innerHTML.
  function render(row) {
    tip.selectAll("*").remove();

    const speaker = cleanSpeaker(row.CharID);
    const isDirection = String(row.CharID).trim().toLowerCase() === STAGE_DIRECTION_ID;

    tip.append("div")
      .style("font-weight", "bold")
      .style("color", isDirection ? "#666" : colorFor(row.CharID, row.WorkID, row))
      .text(speaker.name);

    if (speaker.role) {
      tip.append("div")
        .style("font-size", "11px")
        .style("color", "#777")
        .text(speaker.role);
    }

    tip.append("div")
      .style("font-size", "11px")
      .style("color", "#555")
      .style("margin", "2px 0 6px")
      .style("padding-bottom", "4px")
      .style("border-bottom", "1px solid #eee")
      .text(formatLocation(row.WorkID, row.Section, row.Chapter));

    const lines = cleanLines(row.PlainText);
    const body = tip.append("div");

    lines.slice(0, MAX_LINES).forEach(segments => {
      const line = body.append("div");
      segments.forEach((seg, i) => {
        if (i > 0) line.append("span").text(" ");
        if (seg.direction || isDirection) {
          line.append("em").style("color", "#666").text(seg.text);
        } else {
          line.append("span").text(seg.text);
        }
      });
    });

    if (lines.length > MAX_LINES) {
      body.append("div")
        .style("color", "#888")
        .style("margin-top", "2px")
        .text(`… +${lines.length - MAX_LINES} more lines`);
    }
  }

  // Place near the pointer, flipping left/up when the box would leave the window.
  function position(event) {
    const node = tip.node();
    const w = node.offsetWidth;
    const h = node.offsetHeight;

    let left = event.pageX + OFFSET;
    let top = event.pageY + OFFSET;
    if (event.clientX + OFFSET + w > window.innerWidth) left = event.pageX - OFFSET - w;
    if (event.clientY + OFFSET + h > window.innerHeight) top = event.pageY - OFFSET - h;

    tip.style("left", `${Math.max(0, left)}px`)
       .style("top", `${Math.max(0, top)}px`);
  }

  return {
    show(event, row) {
      render(row);
      tip.style("display", null);
      position(event);
    },
    move(event) {
      position(event);
    },
    hide() {
      tip.style("display", "none");
    }
  };
}
