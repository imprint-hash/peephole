// One look for every map: soft land, blue water, green parks, photo pins.
import { el, icon } from "/kit.js";

export async function openMap(container, options) {
  const maplibre = await import("/vendor/maplibre-gl.mjs");
  const map = new maplibre.Map({
    container, style: "https://tiles.openfreemap.org/styles/liberty", attributionControl: false, ...options,
  });
  map.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-left");
  map.on("style.load", () => {
    map.setProjection({ type: "globe" });
    for (const layer of map.getStyle().layers) {
      const paint = (key, value) => map.setPaintProperty(layer.id, key, value);
      if (layer.type === "background") paint("background-color", "#f6f4ee");
      // Bus stops and shops would fight with our own pins.
      if (layer.id === "natural_earth" || layer.id.startsWith("poi")) map.setLayoutProperty(layer.id, "visibility", "none");
      if (layer.type === "fill" && layer.id.includes("water")) paint("fill-color", "#a8c8f6");
      if (layer.type === "line" && layer.id.startsWith("waterway")) paint("line-color", "#a8c8f6");
      if (layer.type === "fill" && /park|wood|grass/.test(layer.id)) paint("fill-color", "#cfe8bd");
    }
  });
  // Ready as soon as pins can go on. "drawn" comes later, once the land is in.
  await new Promise((done) => { map.once("style.load", done); });
  return { maplibre, map, drawn: new Promise((done) => { map.once("idle", done); }) };
}

export function pin({ text, photo, sign, onclick, label }) {
  return el(onclick ? "button" : "div", { class: `pin${sign ? " spot" : ""}`, onclick, "aria-label": label },
    el("b", {}, text), photo ? el("img", { src: photo, alt: "" }) : el("span", { class: "dot" }, icon(sign ?? "home")));
}
