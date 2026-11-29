#!/usr/bin/env python3
"""Aggiornamento mensile dei civici da OpenStreetMap verso Supabase.

- Scarica tutti i civici del comune (default: Ravenna) da Overpass.
- Li carica con la funzione `importa_civici`: i nuovi vengono aggiunti, quelli esistenti
  aggiornati, MA i campanelli inseriti a mano e i territori già assegnati non vengono toccati.
- I civici nuovi che cadono dentro un territorio esistente vengono assegnati a quel territorio.

Variabili d'ambiente: SUPABASE_URL, SUPABASE_SERVICE_KEY, COMUNE (facoltativa).
Solo libreria standard: nessuna dipendenza da installare.
"""
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]


def norm(s):
    return re.sub(r"\s+", " ", str(s or "").lower()).strip()


def chiave(via, num):
    return f"{norm(via)}|{norm(num)}"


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

    def assegna(self, territorio_id, ids):
        for i in range(0, len(ids), 200):
            blocco = ",".join(str(x) for x in ids[i:i + 200])
            self._req("PATCH", f"/rest/v1/civici?id=in.({blocco})", {"territorio_id": territorio_id},
                      headers={"Prefer": "return=minimal"})


def main():
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    comune = os.environ.get("COMUNE") or "Ravenna"
    if not url or not key:
        raise SystemExit("Mancano SUPABASE_URL o SUPABASE_SERVICE_KEY")
    sb = Supabase(url, key)

    print(f"Scarico i civici di {comune} da OpenStreetMap…")
    righe = converti(scarica_osm(comune)["elements"])
    print(f"{len(righe)} civici trovati")
    if len(righe) < 100:
        raise SystemExit("Troppo pochi civici: probabile errore di Overpass, non aggiorno nulla")

    nuovi = aggiornati = 0
    for i in range(0, len(righe), 2000):
        r = sb.rpc("importa_civici", {"p_righe": righe[i:i + 2000]})
        nuovi += r["nuovi"]
        aggiornati += r["aggiornati"]
    print(f"Caricati: {nuovi} nuovi, {aggiornati} aggiornati")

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
