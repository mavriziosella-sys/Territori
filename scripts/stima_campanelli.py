"""Stima iniziale dei campanelli per civico.

Idea: per ogni sezione di censimento Istat sappiamo quante abitazioni (o famiglie) ci sono.
Quel numero viene distribuito sui civici della sezione, pesando ogni civico con la
dimensione dell'edificio in cui si trova (superficie x piani, da OpenStreetMap):
un condominio prende molti campanelli, una villetta pochi. Ogni civico ha almeno 1 campanello.

Le stime valgono solo finché nessuno verifica il civico: i campanelli inseriti a mano
non vengono mai sovrascritti (lo garantisce importa_civici nel database).
Solo libreria standard.
"""
import json
import math
import urllib.parse
import urllib.request

RESIDENZIALI = {"apartments": 4, "residential": 3, "house": 2, "detached": 2, "semidetached_house": 2,
                "terrace": 2, "villa": 2, "bungalow": 1, "dormitory": 3, "yes": 2}
NON_RESIDENZIALI = {"garage", "garages", "shed", "hut", "roof", "kiosk", "carport", "greenhouse", "barn",
                    "farm_auxiliary", "industrial", "warehouse", "commercial", "retail", "office", "church",
                    "chapel", "school", "university", "kindergarten", "hospital", "public", "civic", "service",
                    "hangar", "parking", "train_station", "transportation", "sports_hall", "stadium",
                    "hotel", "supermarket", "toilets", "bunker", "ruins", "construction", "cabin"}
M_LAT = 110540.0


def m_lon(lat):
    return 111320.0 * math.cos(math.radians(lat))


# ---------------------------------------------------------------- geometria

def dentro_anelli(lat, lon, anelli):
    """Pari-dispari su tutti gli anelli: gestisce anche i buchi e le parti multiple."""
    ins = False
    for poly in anelli:
        j = len(poly) - 1
        for i in range(len(poly)):
            yi, xi = poly[i]
            yj, xj = poly[j]
            if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                ins = not ins
            j = i
    return ins


def dist_bordo_m(lat, lon, poly):
    k = m_lon(lat)
    best = float("inf")
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        ax, ay, bx, by = (a[1] - lon) * k, (a[0] - lat) * M_LAT, (b[1] - lon) * k, (b[0] - lat) * M_LAT
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        t = max(0.0, min(1.0, -(ax * dx + ay * dy) / ll)) if ll else 0.0
        best = min(best, math.hypot(ax + t * dx, ay + t * dy))
    return best


def area_m2(poly):
    if len(poly) < 3:
        return 0.0
    lat0 = poly[0][0]
    k = m_lon(lat0)
    pts = [((p[1] - poly[0][1]) * k, (p[0] - lat0) * M_LAT) for p in poly]
    return abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts)))) / 2


class Griglia:
    def __init__(self, cella):
        self.c, self.g = cella, {}

    def chiave(self, lat, lon):
        return int(math.floor(lat / self.c)), int(math.floor(lon / self.c))

    def aggiungi(self, obj, s, w, n, e):
        a, b = self.chiave(s, w)
        c, d = self.chiave(n, e)
        for i in range(a, c + 1):
            for j in range(b, d + 1):
                self.g.setdefault((i, j), []).append(obj)

    def vicini(self, lat, lon, raggio=0):
        a, b = self.chiave(lat, lon)
        out, visti = [], set()
        for i in range(a - raggio, a + raggio + 1):
            for j in range(b - raggio, b + raggio + 1):
                for o in self.g.get((i, j), ()):
                    if id(o) not in visti:
                        visti.add(id(o))
                        out.append(o)
        return out


def bbox(anelli):
    la = [p[0] for r in anelli for p in r]
    lo = [p[1] for r in anelli for p in r]
    return min(la), min(lo), max(la), max(lo)


# ---------------------------------------------------------------- dati

def carica_sezioni(percorso):
    with open(percorso, encoding="utf-8") as f:
        sez = json.load(f)["sezioni"]
    gr = Griglia(0.005)
    for s in sez:
        gr.aggiungi(s, *bbox(s["anelli"]))
    return sez, gr


def scarica_edifici(comune, overpass, timeout=400):
    q = f"""[out:json][timeout:300];
area["boundary"="administrative"]["admin_level"="8"]["name"="{comune}"]->.a;
way["building"](area.a);
out tags geom;"""
    body = urllib.parse.urlencode({"data": q}).encode()
    ultimo = None
    for ep in overpass:
        try:
            req = urllib.request.Request(ep, data=body, headers={"User-Agent": "territori-aggiornamento/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return edifici_da_osm(json.load(r)["elements"])
        except Exception as e:  # noqa: BLE001
            ultimo = e
    raise RuntimeError(f"edifici OSM non disponibili: {ultimo}")


def peso_edificio(tags, area):
    tipo = (tags.get("building") or "yes").lower()
    try:
        piani = float(str(tags.get("building:levels", "")).replace(",", "."))
    except ValueError:
        piani = 0
    if not piani or piani <= 0 or piani > 60:
        piani = RESIDENZIALI.get(tipo, 2)
    fattore = 0.15 if tipo in NON_RESIDENZIALI else 1.0
    return max(area, 20.0) * piani * fattore


def edifici_da_osm(elements):
    out = []
    for e in elements:
        geom = e.get("geometry")
        if not geom or len(geom) < 4:
            continue
        poly = [[g["lat"], g["lon"]] for g in geom]
        out.append({"poly": poly, "peso": peso_edificio(e.get("tags") or {}, area_m2(poly))})
    return out


# ---------------------------------------------------------------- stima

def stima(righe, sezioni, griglia_sez, edifici=None, base="abitazioni", raggio_m=20.0):
    """Restituisce {chiave: campanelli stimati} e un riepilogo."""
    campo = "fam" if base == "famiglie" else "abi"
    # 1) civico -> sezione
    per_sez, fuori = {}, []
    for r in righe:
        s = next((s for s in griglia_sez.vicini(r["lat"], r["lon"]) if dentro_anelli(r["lat"], r["lon"], s["anelli"])), None)
        if s is None:
            fuori.append(r)
        else:
            per_sez.setdefault(s["id"], (s, []))[1].append(r)

    # 2) civico -> edificio (dentro, oppure il più vicino entro raggio_m)
    edif_di = {}
    if edifici:
        ge = Griglia(0.001)
        for b in edifici:
            ge.aggiungi(b, *bbox([b["poly"]]))
        for r in righe:
            cand = ge.vicini(r["lat"], r["lon"], raggio=1)
            b = next((b for b in cand if dentro_anelli(r["lat"], r["lon"], [b["poly"]])), None)
            if b is None and cand:
                d, b = min(((dist_bordo_m(r["lat"], r["lon"], b["poly"]), b) for b in cand), key=lambda x: x[0])
                if d > raggio_m:
                    b = None
            if b is not None:
                edif_di[r["chiave"]] = b
    quanti = {}
    for b in edif_di.values():
        quanti[id(b)] = quanti.get(id(b), 0) + 1

    # 3) distribuzione nella sezione: 1 a testa + il resto in proporzione al peso
    risultato = {}
    for s, civs in per_sez.values():
        pesi = []
        for r in civs:
            b = edif_di.get(r["chiave"])
            pesi.append(b["peso"] / quanti[id(b)] if b else None)
        noti = sorted(p for p in pesi if p is not None)
        ripiego = noti[len(noti) // 2] if noti else 1.0
        pesi = [p if p is not None else ripiego for p in pesi]
        totale, k = int(s.get(campo) or 0), len(civs)
        extra = max(0, totale - k)
        tot_p = sum(pesi) or 1.0
        quote = [extra * p / tot_p for p in pesi]
        base_int = [int(q) for q in quote]
        resto = extra - sum(base_int)
        for i in sorted(range(k), key=lambda i: quote[i] - base_int[i], reverse=True)[:resto]:
            base_int[i] += 1
        for r, n in zip(civs, base_int):
            # sezione senza abitazioni per l'Istat (porto, zone industriali, spiagge): nessun campanello
            risultato[r["chiave"]] = 0 if totale == 0 and s.get("abi") == 0 else 1 + n
    for r in fuori:
        risultato[r["chiave"]] = 1
    info = {"sezioni_usate": len(per_sez), "civici_fuori_sezioni": len(fuori),
            "civici_con_edificio": len(edif_di), "campanelli_stimati": sum(risultato.values())}
    return risultato, info
