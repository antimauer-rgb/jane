// Mapa (Leaflet + darmowe kafelki), sterowana przez Jane.
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { h } from "./dom";

export class MapView {
  el = h("div", { id: "map" });
  private map: L.Map | null = null;
  private layer = L.layerGroup();
  private pending: any = null;

  ensure() {
    if (this.map) { setTimeout(() => this.map!.invalidateSize(), 50); return; }
    this.map = L.map(this.el, { zoomControl: true, attributionControl: true }).setView([52.07, 19.48], 6);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
      maxZoom: 19, subdomains: "abcd",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
    }).addTo(this.map);
    this.layer.addTo(this.map);
    setTimeout(() => { this.map!.invalidateSize(); if (this.pending) this.show(this.pending); }, 80);
  }

  show(m: { markers?: { lat: number; lon: number; name?: string }[]; route?: [number, number][]; zoom?: number; bbox?: number[] }) {
    if (!this.map) { this.pending = m; return; }
    this.pending = null;
    this.layer.clearLayers();
    const icon = L.divIcon({ className: "", html: '<div class="holo-pin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
    const pts: L.LatLngExpression[] = [];
    for (const mk of m.markers || []) {
      const ll: L.LatLngExpression = [mk.lat, mk.lon];
      pts.push(ll);
      L.marker(ll, { icon }).bindTooltip((mk.name || "").split(",").slice(0, 2).join(","), { direction: "top" }).addTo(this.layer);
    }
    if (m.route?.length) {
      const line = m.route.map(([lon, lat]) => [lat, lon] as L.LatLngTuple);
      const color = getComputedStyle(document.documentElement).getPropertyValue("--holo").trim() || "#2ef";
      L.polyline(line, { color, weight: 7, opacity: 0.18 }).addTo(this.layer);
      L.polyline(line, { color, weight: 2.5, opacity: 0.95, dashArray: "8 6" }).addTo(this.layer);
      this.map.flyToBounds(L.latLngBounds(line), { padding: [30, 30], duration: 1.2 });
    } else if (m.bbox?.length === 4 && !m.zoom) {
      const [s, n, w, e] = m.bbox;
      this.map.flyToBounds([[s, w], [n, e]], { duration: 1.2, maxZoom: 16 });
    } else if (pts.length) this.map.flyTo(pts[0], m.zoom || 13, { duration: 1.2 });
  }
}
