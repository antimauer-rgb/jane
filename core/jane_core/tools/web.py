"""Internet: wyszukiwanie (Groq compound -> DuckDuckGo), czytanie stron, pogoda, mapa."""
from __future__ import annotations

import html
import re

import httpx

from . import N, S, tool
from ..llm import groq
from ..log import log

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) JaneAssistant/1.0"}


@tool("web_search", "Sprawdź w internecie aktualne informacje (newsy, fakty, ceny, wyniki, cokolwiek czego nie jesteś pewna).",
      {"query": S("zapytanie")}, perm="info")
async def web_search(ctx, query: str):
    ctx.emit({"type": "action", "icon": "search", "text": query})
    try:
        ans = await groq.search(query)
        if ans and len(ans) > 40:
            return ans
    except Exception as e:  # noqa: BLE001
        log.info("compound search niedostępny: %s", e)
    try:
        from ddgs import DDGS
        res = DDGS().text(query, max_results=6)
        return "\n".join(f"- {r.get('title')}: {r.get('body')} ({r.get('href')})" for r in res) or "Brak wyników."
    except Exception as e:  # noqa: BLE001
        return f"Wyszukiwanie nie działa: {e}"


@tool("read_webpage", "Pobierz i przeczytaj treść strony WWW (tekst).", {"url": S("URL")}, perm="info")
async def read_webpage(ctx, url: str):
    async with httpx.AsyncClient(timeout=20, follow_redirects=True, headers=UA) as c:
        r = await c.get(url)
    t = re.sub(r"(?is)<(script|style|noscript|svg).*?</\1>", " ", r.text)
    t = re.sub(r"(?s)<[^>]+>", " ", t)
    t = html.unescape(re.sub(r"\s+", " ", t)).strip()
    return t[:5000]


WMO = {0: "bezchmurnie", 1: "przeważnie pogodnie", 2: "częściowe zachmurzenie", 3: "pochmurno", 45: "mgła", 48: "szadź",
       51: "lekka mżawka", 53: "mżawka", 55: "gęsta mżawka", 61: "lekki deszcz", 63: "deszcz", 65: "ulewa",
       66: "marznący deszcz", 71: "lekki śnieg", 73: "śnieg", 75: "intensywny śnieg", 77: "ziarna śniegu",
       80: "przelotny deszcz", 81: "przelotne opady", 82: "gwałtowne ulewy", 85: "przelotny śnieg", 86: "zamieć",
       95: "burza", 96: "burza z gradem", 99: "silna burza z gradem"}


async def geocode(place: str) -> dict | None:
    async with httpx.AsyncClient(timeout=15, headers=UA) as c:
        r = await c.get("https://nominatim.openstreetmap.org/search",
                        params={"q": place, "format": "json", "limit": 1, "accept-language": "pl"})
        j = r.json()
    if not j:
        return None
    return {"lat": float(j[0]["lat"]), "lon": float(j[0]["lon"]), "name": j[0]["display_name"],
            "bbox": [float(x) for x in j[0].get("boundingbox", [])]}


async def _home() -> dict | None:
    from ..memory import memory
    h = memory.kv_get("home_location")
    if h:
        return h
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            j = (await c.get("http://ip-api.com/json/?fields=lat,lon,city")).json()
        h = {"lat": j["lat"], "lon": j["lon"], "name": j["city"]}
        memory.kv_set("home_location", h)
        return h
    except Exception:
        return None


@tool("weather", "Pogoda teraz i prognoza na kilka dni. Bez miejsca = lokalizacja toNy'ego.",
      {"place": S("miasto/miejsce, opcjonalnie"), "days": N("ile dni prognozy 1-7")}, perm="info", required=[])
async def weather(ctx, place: str = "", days: float = 3):
    loc = await geocode(place) if place else await _home()
    if not loc:
        return "Nie wiem gdzie to jest."
    async with httpx.AsyncClient(timeout=15) as c:
        j = (await c.get("https://api.open-meteo.com/v1/forecast", params={
            "latitude": loc["lat"], "longitude": loc["lon"], "timezone": "auto", "forecast_days": int(min(7, max(1, days))),
            "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,precipitation",
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
        })).json()
    cur = j["current"]
    d = j["daily"]
    out = [f"{loc['name'].split(',')[0]}: teraz {cur['temperature_2m']}°C (odczuwalna {cur['apparent_temperature']}°C), "
           f"{WMO.get(cur['weather_code'], '?')}, wiatr {cur['wind_speed_10m']} km/h, wilgotność {cur['relative_humidity_2m']}%."]
    for i, day in enumerate(d["time"]):
        out.append(f"{day}: {WMO.get(d['weather_code'][i], '?')}, {d['temperature_2m_min'][i]}..{d['temperature_2m_max'][i]}°C, "
                   f"opady {d['precipitation_probability_max'][i]}%")
    return "\n".join(out)


@tool("show_map", "Pokaż mapę w aplikacji Jane: miejsce, adres, albo trasę z A do B.",
      {"place": S("miejsce do pokazania"), "route_from": S("start trasy (opcjonalnie)"), "route_to": S("cel trasy (opcjonalnie)"),
       "zoom": N("przybliżenie 3-18")}, perm="info", required=[])
async def show_map(ctx, place: str = "", route_from: str = "", route_to: str = "", zoom: float = 0):
    if route_from and route_to:
        a = await geocode(route_from) if route_from.lower() not in ("tutaj", "dom", "here", "home") else await _home()
        b = await geocode(route_to)
        if not a or not b:
            return "Nie znalazłam jednego z miejsc."
        async with httpx.AsyncClient(timeout=20, headers=UA) as c:
            j = (await c.get(f"https://router.project-osrm.org/route/v1/driving/{a['lon']},{a['lat']};{b['lon']},{b['lat']}",
                             params={"overview": "full", "geometries": "geojson"})).json()
        if j.get("code") != "Ok":
            ctx.emit({"type": "map", "markers": [a, b]})
            return "Pokazuję oba miejsca, trasy nie udało się wyznaczyć."
        rt = j["routes"][0]
        ctx.emit({"type": "map", "markers": [a, b], "route": rt["geometry"]["coordinates"]})
        return f"Trasa: {rt['distance'] / 1000:.1f} km, ok. {rt['duration'] / 60:.0f} min autem."
    loc = await geocode(place) if place else await _home()
    if not loc:
        return "Nie znalazłam takiego miejsca."
    ctx.emit({"type": "map", "markers": [loc], "zoom": int(zoom) if zoom else None, "bbox": loc.get("bbox")})
    return f"Pokazuję: {loc['name']}"


@tool("set_home_location", "Zapamiętaj gdzie mieszka toNy (miasto/adres) - do pogody i map.", {"place": S("miejsce")}, perm="owner")
async def set_home_location(ctx, place: str):
    from ..memory import memory
    loc = await geocode(place)
    if not loc:
        return "Nie znalazłam."
    memory.kv_set("home_location", {"lat": loc["lat"], "lon": loc["lon"], "name": place})
    return f"Zapamiętane: {place}"
