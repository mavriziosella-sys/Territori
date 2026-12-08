#!/usr/bin/env python3
"""Aggiornamento mensile dei civici verso Supabase.

Fonti:
- ANNCSU (Agenzia Entrate/Istat), fonte principale: indirizzario open data della regione,
  filtrato sul comune tramite codice Istat.
- OpenStreetMap, solo a integrazione: entrano i civici OSM che ANNCSU non ha
  (stesso numero entro 30 m = già presente, scartato).

Il caricamento usa la funzione `importa_civici`: i nuovi vengono aggiunti, quelli esistenti
aggiornati, MA i campanelli inseriti a mano e i territori già assegnati non vengono toccati.
I civici OSM ormai coperti da ANNCSU vengono rimossi (se nessuno ne ha inserito i campanelli).
I civici nuovi che cadono dentro un territorio esistente vengono assegnati a quel territorio.

Variabili d'ambiente: SUPABASE_URL, SUPABASE_SERVICE_KEY (obbligatorie);
COMUNE (nome per OSM, default Ravenna), COMUNE_ISTAT (default 039014),
ANNCSU_REGIONE (codice file regionale, default EMIL),
STIMA_CAMPANELLI (abitazioni | famiglie | nessuna, default abitazioni: stima dai dati Istat
per sezione di censimento in dati/sezioni_<istat>.json, vedi stima_campanelli.py).
Solo libreria standard: nessuna dipendenza da installare.
"""
import csv
import sys
import io
import json
import math
import os
import zipfile
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, str(Path(__file__).resolve().parent))
from stima_campanelli import carica_sezioni, scarica_edifici, stima  # noqa: E402

ANNCSU_URL = "https://anncsu.open.agenziaentrate.gov.it/age-inspire/opendata/anncsu/getds.php?INDIR_{}"
PREPOSIZIONI = {"di", "del", "dello", "della", "dei", "degli", "delle", "da", "dal", "dalla", "dai", "dalle",
                "in", "e", "a", "al", "allo", "alla", "ai", "agli", "alle", "su", "sul", "sulla", "per", "tra", "fra"}
ACCENTI = {"A": "à", "E": "è", "I": "ì", "O": "ò", "U": "ù"}
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]


def norm(s):
    return re.sub(r"\s+", " ", str(s or "").lower()).strip()


def chiave(via, num):
    return f"{norm(via)}|{norm(num)}"


def bella_via(odonimo):
    """'VIA DELLA LIBERTA'' -> 'Via della Libertà', 'VIA DELL'ALBERO' -> 'Via dell'Albero'."""
    s = re.sub(r"([AEIOU])'(?=\s|$)", lambda m: ACCENTI[m.group(1)], odonimo.strip().upper())
    parole = []
    for i, w in enumerate(s.split()):
        pezzi = w.split("'")
        out = []
        for j, p in enumerate(pezzi):
            p = p.lower()
            minuscola = (p in PREPOSIZIONI or p in {"dell", "dall", "all", "nell", "sull", "d", "l"}) and (i > 0 or j > 0)
            if j < len(pezzi) - 1 and i > 0 and p in {"dell", "dall", "all", "nell", "sull", "d", "l"}:
                minuscola = True
            out.append(p if minuscola or not p else p[0].upper() + p[1:])
        parole.append("'".join(out))
    return " ".join(parole)


def scarica_anncsu(regione, istat):
    """Restituisce le righe ANNCSU del comune, già nel formato di importa_civici."""
    req = urllib.request.Request(ANNCSU_URL.format(regione), headers={"User-Agent": "territori-aggiornamento/1.0"})
    with urllib.request.urlopen(req, timeout=600) as r:
        dati = r.read()
    if dati[:2] == b"PK":  # zip
        z = zipfile.ZipFile(io.BytesIO(dati))
        nome = next(n for n in z.namelist() if n.lower().endswith((".csv", ".txt")))
        dati = z.read(nome)
    return leggi_anncsu(io.StringIO(dati.decode("latin-1")), istat)


def leggi_anncsu(testo, istat):
    righe = []
    for x in csv.DictReader(testo, delimiter=";"):
        if x.get("CODICE_ISTAT") != istat:
            continue
        try:
            lon = float(x["COORD_X_COMUNE"].replace(",", "."))
            lat = float(x["COORD_Y_COMUNE"].replace(",", "."))
        except (ValueError, AttributeError):
            continue
        if not (-90 < lat < 90 and -180 < lon < 180) or (lat == 0 and lon == 0):
            continue
        num = (x.get("CIVICO") or "").strip()
        if not num:
            continue
        esp = (x.get("ESPONENTE") or "").strip()
        if esp:
            num = f"{num}/{esp}"
        via = bella_via(x.get("ODONIMO") or "")
        righe.append({"chiave": chiave(via, num), "via": via, "numero": num, "lat": lat, "lon": lon,
                      "campanelli": 1, "fonte": f"ANNCSU {x.get('PROGRESSIVO_ACCESSO', '')}".strip()})
    return righe


def num_base(n):
    return re.sub(r"[^0-9a-z]", "", norm(n))


def dist_m(a, b):
    dy = (a["lat"] - b["lat"]) * 110540
    dx = (a["lon"] - b["lon"]) * 111320 * math.cos(math.radians(a["lat"]))
    return math.hypot(dx, dy)


def integra_osm(anncsu, osm, raggio=30.0):
    """Tiene solo i civici OSM che ANNCSU non ha già."""
    chiavi = {r["chiave"] for r in anncsu}
    cella = 0.001  # ~100 m
    griglia = {}
    for r in anncsu:
        griglia.setdefault((int(r["lat"] / cella), int(r["lon"] / cella)), []).append(r)
    tenuti = []
    for o in osm:
        if o["chiave"] in chiavi:
            continue
        cy, cx = int(o["lat"] / cella), int(o["lon"] / cella)
        vicini = [r for dy in (-1, 0, 1) for dx in (-1, 0, 1) for r in griglia.get((cy + dy, cx + dx), [])]
        if any(num_base(r["numero"]) == num_base(o["numero"]) and dist_m(r, o) <= raggio for r in vicini):
            continue
        tenuti.append(o)
    return tenuti


def query_comune(comune):
    return f"""[out:json][timeout:300];
area["boundary"="administrative"]["admin_level"="8"]["name"="{comune}"]->.a;
(node["addr:housenumber"](area.a);way["addr:housenumber"](area.a);relation["addr:housenumber"](area.a););
out center tags;"""


def scarica_osm(comune):
    body = urllib.parse.urlencode({"data": query_comune(comune)}).encode()
    for tentativo in range(3):
        for ep in OVERPASS:
            try:
                req = urllib.request.Request(ep, data=body, headers={"User-Agent": "territori-aggiornamento/1.0"})
                with urllib.request.urlopen(req, timeout=400) as r:
                    return json.load(r)
            except Exception as e:  # noqa: BLE001
                print(f"Overpass {ep} non disponibile: {e}", file=sys.stderr)
        time.sleep(60)
    raise SystemExit("Overpass non risponde: riprovo al prossimo giro")


def converti(elements):
    righe = {}
    for e in elements:
        t = e.get("tags") or {}
        num = t.get("addr:housenumber")
        lat = e.get("lat", (e.get("center") or {}).get("lat"))
        lon = e.get("lon", (e.get("center") or {}).get("lon"))
        if not num or lat is None or lon is None:
            continue
        via = t.get("addr:street") or t.get("addr:place") or "(via sconosciuta)"
        try:
            camp = int(t.get("building:flats", "0"))
        except ValueError:
            camp = 0
        k = chiave(via, num)
        righe[k] = {"chiave": k, "via": via, "numero": num, "lat": lat, "lon": lon,
                    "campanelli": camp if camp > 0 else 1, "fonte": f"OSM {e['type']}/{e['id']}"}
    return list(righe.values())


def pip(lat, lon, poly):
    ins = False
    j = len(poly) - 1
    for i in range(len(poly)):
        yi, xi = poly[i]
        yj, xj = poly[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            ins = not ins
        j = i
    return ins


class Supabase:
    def __init__(self, url, key):
        self.url = url.rstrip("/")
        self.h = {"apikey": key, "Content-Type": "application/json"}
        if not key.startswith("sb_"):  # le vecchie chiavi JWT vanno anche in Authorization
            self.h["Authorization"] = f"Bearer {key}"

    def _req(self, method, path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, method=method, headers={**self.h, **(headers or {})})
        with urllib.request.urlopen(req, timeout=300) as r:
            txt = r.read().decode()
            return json.loads(txt) if txt else None

    def rpc(self, nome, args):
        return self._req("POST", f"/rest/v1/rpc/{nome}", args)

    def tutti(self, path):
        out, start = [], 0
        while True:
            pagina = self._req("GET", path, headers={"Range-Unit": "items", "Range": f"{start}-{start + 999}"})
            out += pagina
            if len(pagina) < 1000:
                return out
            start += 1000

    def elimina(self, ids):
        for i in range(0, len(ids), 200):
            blocco = ",".join(str(x) for x in ids[i:i + 200])
            self._req("DELETE", f"/rest/v1/civici?id=in.({blocco})", headers={"Prefer": "return=minimal"})

    def assegna(self, territorio_id, ids):
        for i in range(0, len(ids), 200):
            blocco = ",".join(str(x) for x in ids[i:i + 200])
            self._req("PATCH", f"/rest/v1/civici?id=in.({blocco})", {"territorio_id": territorio_id},
                      headers={"Prefer": "return=minimal"})


def main():
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    comune = os.environ.get("COMUNE") or "Ravenna"
    istat = os.environ.get("COMUNE_ISTAT") or "039014"
    regione = os.environ.get("ANNCSU_REGIONE") or "EMIL"
    sb = Supabase(url, key)

    anncsu = []
    try:
        print(f"Scarico ANNCSU ({regione}) e filtro il comune {istat}…")
        anncsu = scarica_anncsu(regione, istat)
        print(f"ANNCSU: {len(anncsu)} civici con coordinate")
    except Exception as e:  # noqa: BLE001
        print(f"ANNCSU non disponibile ({e}): uso solo OpenStreetMap", file=sys.stderr)

    osm = []
    try:
        print(f"Scarico i civici di {comune} da OpenStreetMap…")
        osm = converti(scarica_osm(comune)["elements"])
        print(f"OSM: {len(osm)} civici")
    except BaseException as e:  # noqa: BLE001
        print(f"OpenStreetMap non disponibile ({e})", file=sys.stderr)

    osm_extra = integra_osm(anncsu, osm) if anncsu else osm
    righe = anncsu + osm_extra
    print(f"Da caricare: {len(anncsu)} ANNCSU + {len(osm_extra)} solo OSM")
    if len(righe) < 100:
        raise SystemExit("Troppo pochi civici: probabile errore delle fonti, non aggiorno nulla")

    # stima iniziale dei campanelli da Istat (abitazioni per sezione) + edifici OSM
    base = (os.environ.get("STIMA_CAMPANELLI") or "abitazioni").lower()
    percorso = Path(__file__).resolve().parent.parent / "dati" / f"sezioni_{istat}.json"
    if base != "nessuna" and percorso.exists():
        sezioni, griglia = carica_sezioni(percorso)
        edifici = None
        try:
            print("Scarico gli edifici da OpenStreetMap per pesare i civici…")
            edifici = scarica_edifici(comune, OVERPASS)
            print(f"Edifici: {len(edifici)}")
        except Exception as e:  # noqa: BLE001
            print(f"Stima senza edifici ({e}): distribuzione uniforme nella sezione", file=sys.stderr)
        stime, info = stima(righe, sezioni, griglia, edifici, base)
        for r in righe:
            if r["chiave"] in stime:
                r["campanelli"] = max(stime[r["chiave"]], r["campanelli"])
        print(f"Stima campanelli ({base}): {info}")
    else:
        print("Stima campanelli disattivata o sezioni Istat assenti: 1 campanello per civico")

    nuovi = aggiornati = 0
    for i in range(0, len(righe), 2000):
        r = sb.rpc("importa_civici", {"p_righe": righe[i:i + 2000]})
        nuovi += r["nuovi"]
        aggiornati += r["aggiornati"]
    print(f"Caricati: {nuovi} nuovi, {aggiornati} aggiornati")

    if anncsu:  # pulizia: civici OSM ora coperti da ANNCSU (solo se nessuno ne ha inserito i campanelli)
        tieni = {r["chiave"] for r in osm_extra}
        try:
            vecchi = sb.tutti("/rest/v1/civici?select=id,chiave&fonte=like.OSM*&campanelli_manuale=is.false&non_visitare=is.false&order=id")
        except urllib.error.HTTPError:  # database senza la colonna non_visitare (aggiornamento_3 non eseguito)
            vecchi = sb.tutti("/rest/v1/civici?select=id,chiave&fonte=like.OSM*&campanelli_manuale=is.false&order=id")
        via = [c["id"] for c in vecchi if c["chiave"] not in tieni]
        if via:
            sb.elimina(via)
        print(f"Civici OSM rimossi perché già presenti in ANNCSU: {len(via)}")

    territori = sb.tutti("/rest/v1/territori?select=id,poligono&order=id")
    liberi = sb.tutti("/rest/v1/civici?select=id,lat,lon&territorio_id=is.null&order=id")
    assegnati = 0
    for t in territori:
        ids = [c["id"] for c in liberi if pip(c["lat"], c["lon"], t["poligono"])]
        if ids:
            sb.assegna(t["id"], ids)
            assegnati += len(ids)
            liberi = [c for c in liberi if c["id"] not in set(ids)]
    print(f"Civici nuovi assegnati a territori esistenti: {assegnati}")


if __name__ == "__main__":
    main()
