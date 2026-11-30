// Stacked play timelines: one row per play, one colored bar per paragraph.
// Rows are aligned by act: every act gets one shared column, as wide as the
// longest version of that act among the stacked plays, and each play stretches
// its bars to fill the column. Acts only some plays have still get a column
// (empty in the other rows), which can make the timeline wider than its base
// width. A fisheye follows the mouse across all rows (shift-click to lock).
//
// Usage:
//   const timeline = createTimeline({ container: "#timeline", tooltip, colorFor, onSelect, onRemove });
//   timeline.draw([{ workId, title, rows }, ...], activeIndex);
//   timeline.recolor();              // re-apply colorFor without redrawing
//
// `tooltip`  - object with show(event, row) / move(event) / hide() (see tooltip.js)
// `colorFor` - function(CharID, WorkID) -> fill color for that speaker's bars
// `onSelect` - function(index), called when a row's title is clicked
// `onRemove` - function(index), called when a row's "×" is clicked
//
// The module knows nothing about plays or characters beyond the rows it is given.

function createTimeline({ container, tooltip, colorFor, onSelect = () => {}, onRemove = () => {} }) {
  const baseWidth = 900;
  const margin = { top: 6, right: 20, bottom: 0, left: 20 };
  const innerWidth = baseWidth - margin.left - margin.right;   // width the shared acts fit in

  // Row layout
  const TITLE_HEIGHT = 16;
  const BAR_HEIGHT = 30;
  const ROW_HEIGHT = TITLE_HEIGHT + BAR_HEIGHT + 20;   // + scene ticks and labels
  const FOOTER_HEIGHT = 36;                           // act labels + hint
  const MIN_COL = 24;                                 // narrowest act column

  let totalWidth = innerWidth;   // can grow when some acts are not in every row

  // ---- Fisheye -------------------------------------------------------------
  // Sarkar-Brown 1D fisheye over the whole timeline. `fisheyeFocus` is the
  // x position (in chart coordinates) being magnified; null = no distortion.
  const FISHEYE_DISTORTION = 6;
  let fisheyeFocus = null;
  let fisheyeLocked = false;

  function fisheye(x) {
    const a = fisheyeFocus;
    if (a === null) return x;
    const d = FISHEYE_DISTORTION;
    const left = x < a;
    const m = left ? a : totalWidth - a;   // distance from focus to the edge
    if (m <= 0) return x;
    const t = Math.abs(x - a) / m;
    const g = ((d + 1) * t) / (d * t + 1);
    return a + (left ? -1 : 1) * g * m;
  }

  // ---- Static elements (created once) ----------------------------------------

  const svg = d3.select(container).append("svg");

  const chartGroup = svg.append("g")
    .attr("transform", `translate(${margin.left},${margin.top})`);

  // Transparent background so mouse events fire over gaps and the label area.
  const capture = chartGroup.append("rect")
    .attr("class", "fisheye-capture")
    .attr("fill", "transparent");

  // Everything that depends on the plays is drawn into this layer.
  const layer = chartGroup.append("g").attr("class", "timeline-layer");

  // Marker showing where the fisheye is locked (above the bars).
  const lockMarker = chartGroup.append("path")
    .attr("class", "lock-marker")
    .attr("d", "M-5,-6 L5,-6 L0,2 Z")
    .attr("fill", "#333")
    .style("display", "none")
    .style("pointer-events", "none");

  const hint = svg.append("text")
    .attr("x", margin.left)
    .style("font-size", "11px")
    .style("fill", "#666");

  // ---- Layout --------------------------------------------------------------

  // Shared act columns: { act, x0, x1 } in act order.
  function layoutColumns(tracks) {
    const countsByTrack = tracks.map(t => d3.rollup(t.rows, v => v.length, r => +r.Section));
    const acts = [...new Set(countsByTrack.flatMap(c => [...c.keys()]))].sort((a, b) => a - b);
    const maxCount = new Map(acts.map(a => [a, d3.max(countsByTrack, c => c.get(a) ?? 0)]));

    let shared = acts.filter(a => countsByTrack.every(c => c.has(a)));
    if (!shared.length) shared = acts;

    // Pixels per speech, chosen so the shared acts fill innerWidth exactly.
    // Acts that would be narrower than MIN_COL are pinned to MIN_COL first.
    let pinned = new Set();
    let unit = 0;
    for (let i = 0; i <= shared.length; i++) {
      const free = shared.filter(a => !pinned.has(a));
      const freeCount = d3.sum(free, a => maxCount.get(a));
      unit = freeCount ? (innerWidth - pinned.size * MIN_COL) / freeCount : 0;
      const tooSmall = free.filter(a => maxCount.get(a) * unit < MIN_COL);
      if (!tooSmall.length) break;
      tooSmall.forEach(a => pinned.add(a));
    }

    let x = 0;
    return acts.map(act => {
      const w = Math.max(MIN_COL, maxCount.get(act) * unit);
      const col = { act, x0: x, x1: x + w };
      x += w;
      return col;
    });
  }

  // ---- Drawing -------------------------------------------------------------

  // One act of one row, stretched to fill the act's shared column.
  function drawTrackAct(trackGroup, rows, act, x0, x1) {
    const actRows = rows.filter(row => +row.Section === act);
    if (!actRows.length) return;

    // Undistorted x positions in chart coordinates, so the fisheye can be
    // applied across all acts and rows at once.
    const xScale = d3.scaleLinear()
      .domain([0, actRows.length])
      .range([x0, x1]);

    const actGroup = trackGroup.append("g")
      .attr("class", `act-${act}`);

    // 1. The timeline blocks
    actGroup.selectAll("rect")
      .data(actRows.map((d, i) => ({ ...d, x0: xScale(i), x1: xScale(i + 1) })))
      .enter()
      .append("rect")
      .attr("class", "block")
      .attr("y", TITLE_HEIGHT)
      .attr("height", BAR_HEIGHT)
      .attr("fill", d => colorFor(d.CharID, d.WorkID))
      .on("mouseenter", (event, d) => tooltip.show(event, d))
      .on("mousemove", event => tooltip.move(event))
      .on("mouseleave", () => tooltip.hide());

    // 2. Where each Scene (Chapter) starts in this act
    const sceneStarts = [];
    let currentChapter = null;
    actRows.forEach((row, i) => {
      const chapterNum = +row.Chapter;
      if (chapterNum !== currentChapter) {
        sceneStarts.push({ act, scene: chapterNum, xPos: xScale(i) });
        currentChapter = chapterNum;
      }
    });

    const barBottom = TITLE_HEIGHT + BAR_HEIGHT;

    // 3. A small tick mark at the start of each Scene
    actGroup.selectAll(".scene-tick")
      .data(sceneStarts)
      .enter()
      .append("line")
      .attr("class", "scene-tick")
      .attr("y1", barBottom)
      .attr("y2", barBottom + 5)
      .attr("stroke", "#333");

    // 4. "Act.Scene" labels (e.g., "1.1", "1.2") at each Scene start
    actGroup.selectAll(".scene-label")
      .data(sceneStarts)
      .enter()
      .append("text")
      .attr("class", "scene-label")
      .attr("y", barBottom + 15)
      .style("font-size", "10px")
      .style("fill", "#444")
      .text(d => `${d.act}.${d.scene}`);
  }

  function drawTrackHeader(trackGroup, track, index, isActive, canRemove) {
    let x = 0;
    if (canRemove) {
      trackGroup.append("text")
        .attr("class", "track-remove")
        .attr("x", 0)
        .attr("y", 11)
        .style("font-size", "13px")
        .style("fill", "#999")
        .style("cursor", "pointer")
        .text("×")
        .on("click", event => {
          if (event.shiftKey) return;
          onRemove(index);
        })
        .append("title").text("Remove this timeline");
      x = 14;
    }

    trackGroup.append("text")
      .attr("class", "track-title")
      .attr("x", x)
      .attr("y", 11)
      .style("font-size", "12px")
      .style("font-weight", isActive ? "bold" : "normal")
      .style("fill", isActive ? "#000" : "#666")
      .style("cursor", "pointer")
      .text(track.title)
      .on("click", event => {
        if (event.shiftKey) return;
        onSelect(index);
      });
  }

  // Reposition everything through the fisheye.
  function updateFisheye(animate) {
    const t = animate ? d3.transition().duration(250) : null;
    const sel = s => (t ? layer.selectAll(s).transition(t) : layer.selectAll(s));

    sel("rect.block")
      .attr("x", d => fisheye(d.x0))
      .attr("width", d => Math.max(1, fisheye(d.x1) - fisheye(d.x0)));
    sel(".scene-tick")
      .attr("x1", d => fisheye(d.xPos))
      .attr("x2", d => fisheye(d.xPos));
    sel(".act-label")
      .attr("x", d => (fisheye(d.x0) + fisheye(d.x1)) / 2);
    sel(".act-line")
      .attr("x1", d => fisheye(d))
      .attr("x2", d => fisheye(d));

    // Hide scene labels that would collide with the next one, row by row.
    layer.selectAll("g.track").each(function () {
      const labels = d3.select(this).selectAll(".scene-label").nodes()
        .map(n => ({ n, x: fisheye(d3.select(n).datum().xPos) }))
        .sort((a, b) => a.x - b.x);
      let lastShown = -Infinity;
      labels.forEach(({ n, x }) => {
        const show = x - lastShown >= 18;
        if (show) lastShown = x;
        const s = d3.select(n).style("display", show ? null : "none");
        (t ? s.transition(t) : s).attr("x", x + 2);
      });
    });

    lockMarker
      .style("display", fisheyeLocked ? null : "none")
      .attr("transform", `translate(${fisheyeFocus ?? 0},${TITLE_HEIGHT})`);
    hint.text(fisheyeLocked
      ? "Fisheye locked — shift-click to unlock"
      : "Hover to magnify — shift-click to lock the fisheye on a section");
  }

  // ---- Interaction -----------------------------------------------------------

  const clampX = x => Math.max(0, Math.min(totalWidth, x));

  chartGroup
    .on("mousemove", event => {
      if (fisheyeLocked) return;
      fisheyeFocus = clampX(d3.pointer(event, chartGroup.node())[0]);
      updateFisheye(false);
    })
    .on("mouseleave", () => {
      if (fisheyeLocked) return;
      fisheyeFocus = null;
      updateFisheye(true);
    })
    .on("click", event => {
      if (!event.shiftKey) return;
      const x = clampX(d3.pointer(event, chartGroup.node())[0]);
      // Shift-click toggles: lock on this section, or unlock and follow the mouse.
      fisheyeLocked = !fisheyeLocked;
      fisheyeFocus = x;
      updateFisheye(true);
    });

  // ---- Public API ----------------------------------------------------------

  return {
    // Redraw the whole stack. `tracks` = [{ workId, title, rows }].
    draw(tracks, activeIndex = 0) {
      layer.selectAll("*").interrupt().remove();
      tooltip.hide();

      const columns = layoutColumns(tracks);
      totalWidth = columns.length ? columns[columns.length - 1].x1 : innerWidth;
      const stackHeight = tracks.length * ROW_HEIGHT;

      svg.attr("width", totalWidth + margin.left + margin.right)
         .attr("height", margin.top + stackHeight + FOOTER_HEIGHT);
      capture.attr("width", totalWidth).attr("height", stackHeight + 20);
      hint.attr("y", margin.top + stackHeight + 32);

      // Faint lines at the act boundaries, through every row.
      const edges = [...new Set(columns.flatMap(c => [c.x0, c.x1]))];
      layer.selectAll(".act-line")
        .data(edges)
        .enter()
        .append("line")
        .attr("class", "act-line")
        .attr("y1", 0)
        .attr("y2", stackHeight)
        .attr("stroke", "#e2e2e2");

      tracks.forEach((track, i) => {
        const trackGroup = layer.append("g")
          .attr("class", "track")
          .attr("transform", `translate(0,${i * ROW_HEIGHT})`);
        drawTrackHeader(trackGroup, track, i, i === activeIndex, tracks.length > 1);
        columns.forEach(c => drawTrackAct(trackGroup, track.rows, c.act, c.x0, c.x1));
      });

      // Shared act labels under the whole stack.
      layer.selectAll(".act-label")
        .data(columns.map(c => ({ x0: c.x0, x1: c.x1, act: c.act })))
        .enter()
        .append("text")
        .attr("class", "act-label")
        .attr("y", stackHeight + 10)
        .attr("text-anchor", "middle")
        .style("font-size", "12px")
        .style("font-weight", "bold")
        .text(d => (d.act === 0 ? "Prologue" : `Act ${d.act}`));

      fisheyeFocus = null;
      fisheyeLocked = false;
      updateFisheye(false);
    },

    // Re-apply colorFor to every bar, e.g. after the color menu changes.
    recolor() {
      layer.selectAll("rect.block").attr("fill", d => colorFor(d.CharID, d.WorkID));
    }
  };
}
