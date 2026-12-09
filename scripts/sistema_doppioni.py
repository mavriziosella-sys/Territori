"""Toglie i territori doppi rimasti dopo l'importazione della proposta.

Dopo l'importazione possono restare territori vecchi con pochi civici: quelli che nel
database ci sono ma nella proposta no (civici nuovi o aggiunti dopo). In quel caso il
territorio nuovo con lo stesso nome ha preso il suffisso " · Ravenna Marina".

Questo script:
  1. passa i civici rimasti nei territori vecchi al territorio nuovo che li contiene
     (o al più vicino); quelli fuori dal confine della congregazione restano liberi;
  2. elimina i territori vecchi rimasti vuoti (tranne quelli con uscite nel registro,
     a meno di ELIMINA_STORICO=true);
  3. ridà ai territori nuovi il nome senza suffisso, se è libero.

Variabili: SUPABASE_URL, SUPABASE_SERVICE_KEY, ESEGUI ("true" per scrivere; altrimenti prova).
"""
import json, math, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(__file__))
from aggiorna_civici import Supabase
from importa_proposta import dentro, FILE, CONFINE


def metri(a, b):
    return math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * math.cos(math.radians(a[0])))


def sistema(sb, esegui, log=print):
    proposta = json.load(open(FILE, encoding="utf-8"))["territori"]
    nomi = {t["nome"] for t in proposta}
    zone = {t["zona"].title() for t in proposta}
    suff = lambda n: next((n[: -len(" · " + z)] for z in zone if n.endswith(" · " + z) and n[: -len(" · " + z)] in nomi), None)
    anello = json.load(open(CONFINE, encoding="utf-8"))["poligono"] if os.path.exists(CONFINE) else None

    territori = sb.tutti("/rest/v1/territori?select=id,nome,poligono&order=id")
    civici = sb.tutti("/rest/v1/civici?select=id,territorio_id,lat,lon&territorio_id=not.is.null&order=id")
    try:
        con_storico = {a["territorio_id"] for a in sb.tutti("/rest/v1/assegnazioni?select=territorio_id")}
    except Exception:
        con_storico = set()

    # territori nuovi = quelli della proposta (nome uguale o con il suffisso della zona); per un nome
    # presente due volte senza suffisso vale il più recente (id maggiore)
    per_nome = {}
    for t in territori:
        if t["nome"] in nomi: per_nome.setdefault(t["nome"], []).append(t)
    nuovi = {t["id"]: t for t in territori if suff(t["nome"])}
    for n, ts in per_nome.items():
        if not any(suff(x["nome"]) == n for x in nuovi.values()):
            t = max(ts, key=lambda x: x["id"]); nuovi[t["id"]] = t
    vecchi = {t["id"]: t for t in territori if t["id"] not in nuovi}
    log(f"Territori: {len(territori)} · della proposta {len(nuovi)} · altri {len(vecchi)}")
    if not vecchi:
        log("Nessun doppione da sistemare.")
    # civici dei territori nuovi, per trovare il più vicino
    vicini = [(c["lat"], c["lon"], c["territorio_id"]) for c in civici if c["territorio_id"] in nuovi]

    def bersaglio(c):
        for t in nuovi.values():
            if dentro(c["lat"], c["lon"], t["poligono"]): return t["id"]
        return min(vicini, key=lambda v: metri((c["lat"], c["lon"]), v))[2] if vicini else None

    spostati, liberati = {}, []
    for c in civici:
        if c["territorio_id"] not in vecchi: continue
        if anello and not dentro(c["lat"], c["lon"], anello): liberati.append(c["id"]); continue
        b = bersaglio(c)
        if b: spostati.setdefault(b, []).append(c["id"])
        else: liberati.append(c["id"])
    elimina_storico = os.environ.get("ELIMINA_STORICO", "false").lower() == "true"
    da_eliminare = [i for i in vecchi if elimina_storico or i not in con_storico]
    tenuti = [vecchi[i]["nome"] for i in vecchi if i not in da_eliminare]
    log(f"Civici da passare ai territori nuovi: {sum(len(v) for v in spostati.values())}; fuori dal confine (liberati): {len(liberati)}")
    log(f"Territori vecchi da eliminare: {len(da_eliminare)}" + (f"; tenuti perché hanno uscite nel registro: {', '.join(tenuti[:20])}" if tenuti else ""))
    if vecchi:
        log("Es.: " + ", ".join(f"{vecchi[i]['nome']}" for i in list(vecchi)[:15]))

    occupati = {t["nome"] for t in territori if t["id"] not in da_eliminare}
    rinomina = {}
    for t in nuovi.values():
        base = suff(t["nome"])
        if base and (base not in occupati or all(x["id"] in da_eliminare or x["id"] == t["id"] for x in territori if x["nome"] == base)):
            rinomina[t["id"]] = base
    log(f"Territori nuovi che riprendono il nome senza suffisso: {len(rinomina)}")

    if not esegui:
        log("Prova finita: rilancia con «esegui» spuntato per scrivere davvero.")
        return
    for tid, ids in spostati.items(): sb.assegna(tid, ids)
    for i in range(0, len(liberati), 200):
        blocco = ",".join(str(x) for x in liberati[i:i + 200])
        sb._req("PATCH", f"/rest/v1/civici?id=in.({blocco})", {"territorio_id": None}, headers={"Prefer": "return=minimal"})
    for i in range(0, len(da_eliminare), 100):
        blocco = ",".join(str(x) for x in da_eliminare[i:i + 100])
        sb._req("DELETE", f"/rest/v1/territori?id=in.({urllib.parse.quote(blocco)})", headers={"Prefer": "return=minimal"})
    for tid, nome in rinomina.items():
        sb._req("PATCH", f"/rest/v1/territori?id=eq.{tid}", {"nome": nome}, headers={"Prefer": "return=minimal"})
    log(f"Fatto: spostati {sum(len(v) for v in spostati.values())} civici, eliminati {len(da_eliminare)} territori, rinominati {len(rinomina)}.")


if __name__ == "__main__":
    sb = Supabase(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    sistema(sb, os.environ.get("ESEGUI", "false").lower() == "true")
