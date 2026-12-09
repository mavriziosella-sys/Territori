"""Carica nell'app i territori di dati/proposta_territori.json.

Variabili d'ambiente:
  SUPABASE_URL, SUPABASE_SERVICE_KEY   come per aggiorna_civici.py
  ESEGUI      "true" per scrivere davvero; altrimenti è una prova che stampa solo cosa farebbe
  FUORI      "libera" (predefinito): i civici fuori da dati/confine_congregazione.json escono dai territori
             "tieni": restano dove sono
  VECCHI      cosa fare dei territori attuali che restano senza civici:
              "tieni"            li lascia (vuoti) con il loro storico
              "elimina_vuoti"    li elimina, tranne quelli che hanno uscite nel registro
              "elimina_tutti"    li elimina anche se hanno uscite (lo storico di quei territori si perde)
"""
import json, os, sys, urllib.parse
sys.path.insert(0, os.path.dirname(__file__))
from aggiorna_civici import Supabase

FILE = os.path.join(os.path.dirname(__file__), "..", "dati", "proposta_territori.json")
CONFINE = os.path.join(os.path.dirname(__file__), "..", "dati", "confine_congregazione.json")


def dentro(lat, lon, anello):
    ins = False
    for i in range(len(anello)):
        (a1, o1), (a2, o2) = anello[i], anello[i - 1]
        if (a1 > lat) != (a2 > lat) and lon < (o2 - o1) * (lat - a1) / (a2 - a1) + o1:
            ins = not ins
    return ins


def main():
    sb = Supabase(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    esegui = os.environ.get("ESEGUI", "false").lower() == "true"
    vecchi_modo = os.environ.get("VECCHI", "tieni")
    fuori_modo = os.environ.get("FUORI", "libera")
    proposta = json.load(open(FILE, encoding="utf-8"))["territori"]
    print(f"{'ESECUZIONE' if esegui else 'PROVA (non scrive niente)'} · territori attuali senza civici: {vecchi_modo}")
    print(f"Proposta: {len(proposta)} territori, {sum(len(t['civici']) for t in proposta)} civici")

    civici = sb.tutti("/rest/v1/civici?select=id,chiave,territorio_id,lat,lon&order=id")
    per_chiave = {c["chiave"]: c for c in civici}
    territori = {t["id"]: t for t in sb.tutti("/rest/v1/territori?select=id,nome&order=id")}
    try:
        con_storico = {a["territorio_id"] for a in sb.tutti("/rest/v1/assegnazioni?select=territorio_id")}
    except Exception:  # registro non ancora creato
        con_storico = set()
    print(f"Nel database: {len(civici)} civici, {len(territori)} territori, {len(con_storico)} con uscite nel registro")

    mancanti = [k for t in proposta for k in t["civici"] if k not in per_chiave]
    if mancanti:
        print(f"Attenzione: {len(mancanti)} civici della proposta non sono nel database (saltati), es. {mancanti[:5]}")
    ids_proposta = {per_chiave[k]["id"] for t in proposta for k in t["civici"] if k in per_chiave}
    da_liberare = []
    if fuori_modo == "libera" and os.path.exists(CONFINE):
        anello = json.load(open(CONFINE, encoding="utf-8"))["poligono"]
        da_liberare = [c for c in civici if c["territorio_id"] is not None and c["id"] not in ids_proposta
                       and not dentro(c["lat"], c["lon"], anello)]
        print(f"Civici fuori dal confine della congregazione che escono dai territori: {len(da_liberare)}"
              + (" (da " + ", ".join(sorted({territori.get(c['territorio_id'], {}).get('nome', str(c['territorio_id'])) for c in da_liberare})[:20]) + ")" if da_liberare else ""))
    liberati = {c["id"] for c in da_liberare}
    coinvolti = ({per_chiave[k]["territorio_id"] for t in proposta for k in t["civici"] if k in per_chiave}
                 | {c["territorio_id"] for c in da_liberare}) - {None}
    restano = {}
    for c in civici:
        if c["territorio_id"] in coinvolti and c["id"] not in ids_proposta and c["id"] not in liberati:
            restano[c["territorio_id"]] = restano.get(c["territorio_id"], 0) + 1
    vuoti = sorted(coinvolti - set(restano))
    print(f"Territori attuali toccati: {len(coinvolti)}; resterebbero senza civici: {len(vuoti)}; "
          f"di questi con uscite nel registro: {len([x for x in vuoti if x in con_storico])}")
    if restano:
        print("Territori attuali che perdono solo una parte dei civici (restano con gli altri):",
              ", ".join(f"{territori.get(i, {}).get('nome', i)} ({n})" for i, n in sorted(restano.items())[:30]))

    nomi_usati = {t["nome"] for i, t in territori.items() if not (vecchi_modo != "tieni" and i in vuoti)}
    doppi = [t for t in proposta if t["nome"] in nomi_usati]
    if doppi:
        print(f"{len(doppi)} nomi esistono già: ai nuovi aggiungo il nome della zona, es. «{doppi[0]['nome']} · {doppi[0]['zona'].title()}»")

    if not esegui:
        print("Prova finita: rilancia con «esegui» spuntato per scrivere davvero.")
        return

    creati = 0
    for t in proposta:
        nome = t["nome"] if t["nome"] not in nomi_usati else f"{t['nome']} · {t['zona'].title()}"
        r = sb._req("POST", "/rest/v1/territori", {"nome": nome, "colore": t["colore"], "poligono": t["poligono"]},
                    headers={"Prefer": "return=representation"})
        tid = r[0]["id"]
        sb.assegna(tid, [per_chiave[k]["id"] for k in t["civici"] if k in per_chiave])
        creati += 1
        if creati % 25 == 0:
            print(f"  {creati}/{len(proposta)} territori creati")
    print(f"Creati {creati} territori")
    ids = [c["id"] for c in da_liberare]
    for i in range(0, len(ids), 200):
        blocco = ",".join(str(x) for x in ids[i:i + 200])
        sb._req("PATCH", f"/rest/v1/civici?id=in.({blocco})", {"territorio_id": None}, headers={"Prefer": "return=minimal"})
    if ids:
        print(f"Tolti dai territori {len(ids)} civici fuori dal confine")

    if vecchi_modo in ("elimina_vuoti", "elimina_tutti"):
        da_eliminare = [i for i in vuoti if vecchi_modo == "elimina_tutti" or i not in con_storico]
        for i in range(0, len(da_eliminare), 100):
            blocco = ",".join(str(x) for x in da_eliminare[i:i + 100])
            sb._req("DELETE", f"/rest/v1/territori?id=in.({urllib.parse.quote(blocco)})", headers={"Prefer": "return=minimal"})
        print(f"Eliminati {len(da_eliminare)} territori attuali rimasti vuoti; tenuti {len(vuoti) - len(da_eliminare)}")

    # civici rimasti nei territori vecchi (nel database ma non nella proposta): al territorio nuovo che li contiene
    from sistema_doppioni import sistema
    sistema(sb, True)


if __name__ == "__main__":
    main()
