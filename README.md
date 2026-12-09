# Territori

Web app per il censimento dei civici e dei campanelli e per la divisione in territori, con mappa interattiva.

- **Amministratore**: importa i civici, disegna i territori a mano o li fa dividere in automatico con lo stesso numero di campanelli, assegna ogni territorio a una persona.
- **Utente**: vede solo i territori assegnati a lui e aggiorna il numero di campanelli, da PC o da telefono.
- **Dati**: Supabase (database + login). Si salva solo il numero di campanelli per civico, nessun nome.
- **Aggiornamento automatico**: il giorno 1 di ogni mese GitHub scarica i civici di Ravenna da **ANNCSU** (archivio nazionale Agenzia Entrate/Istat, fonte principale, ~78.000 civici con coordinate) e da **OpenStreetMap** (solo per i civici che ANNCSU non ha). I campanelli inseriti a mano e i territori non vengono toccati.

Indirizzo dell'app (dopo il passo 6): **https://mavriziosella-sys.github.io/Territori/**

---

## Modalità attuale: senza login

Per ora l'app è in **modalità aperta**: si apre senza accesso e chiunque abbia il link vede e modifica tutto.
- Database: dopo `schema.sql` si esegue anche [`supabase/modalita_aperta.sql`](supabase/modalita_aperta.sql).
- App: in `config.js` c'è `senzaLogin: true`.
- Con questa modalità il passo 3 qui sotto (accesso e utenti) si salta.

**Per attivare il login più avanti**: riesegui `schema.sql` nell'SQL Editor (toglie l'accesso anonimo e ripristina le regole), metti `senzaLogin: false` in `config.js` e segui il passo 3. Civici, campanelli e territori restano.

---

## Messa in funzione (una volta sola, circa 20 minuti)

### 1. Crea il progetto Supabase
1. Vai su https://supabase.com e accedi (puoi usare lo stesso account GitHub).
2. **New project** → nome `territori`, regione **Central EU (Frankfurt)**, scegli una password del database e conservala.
3. Attendi un paio di minuti che il progetto sia pronto.

### 2. Crea il database
1. Nel menu a sinistra: **SQL Editor** → **New query**.
2. Copia tutto il contenuto di [`supabase/schema.sql`](supabase/schema.sql), incollalo e premi **Run**.

### 3. Configura l'accesso
1. **Authentication → Sign In / Providers**: lascia attivo **Email** e **disattiva** “Allow new users to sign up”. Così entra solo chi inviti tu.
2. **Authentication → URL Configuration**:
   - Site URL: `https://mavriziosella-sys.github.io/Territori/`
   - Redirect URLs: aggiungi `https://mavriziosella-sys.github.io/Territori/`
3. **Authentication → Users → Add user → Send invitation**: inserisci la tua email.
4. Apri l'email d'invito e clicca il link (crea il tuo profilo).
5. Torna in **SQL Editor** e rendi admin il tuo account:
   ```sql
   update public.profili set ruolo = 'admin', nome = 'Maurizio' where email = 'TUA-EMAIL';
   ```

### 4. Collega l'app a Supabase
1. In Supabase: **Project Settings → API** (o **Data API**). Copia **Project URL** e la chiave **anon public**.
2. Su GitHub apri [`config.js`](config.js) → icona matita → sostituisci `INCOLLA_QUI_PROJECT_URL` e `INCOLLA_QUI_ANON_KEY` → **Commit changes**.

La chiave *anon* può stare in un repository pubblico: i dati sono protetti dalle regole del database.

### 5. Collega l'aggiornamento mensile
Su GitHub: **Settings → Secrets and variables → Actions → New repository secret**:
- `SUPABASE_URL` = il Project URL
- `SUPABASE_SERVICE_KEY` = la chiave **service_role** (in Supabase, stessa pagina API)

⚠️ La chiave *service_role* dà accesso completo: va **solo** nei secret di GitHub, mai in `config.js` né altrove.

Poi carica subito i civici: **Actions → Aggiorna civici → Run workflow**. In pochi minuti il database contiene tutti i civici di Ravenna presenti su OpenStreetMap.

Per un altro comune: **Settings → Secrets and variables → Actions → Variables** crea `COMUNE` (nome esatto, per OSM), `COMUNE_ISTAT` (codice Istat a 6 cifre) e, se fuori dall'Emilia-Romagna, `ANNCSU_REGIONE` (codice del file regionale ANNCSU, es. `LOMB`, `VENE`, `TOSC`).

### 6. Pubblica la pagina
**Settings → Pages** → Source: *Deploy from a branch* → Branch `main`, cartella `/ (root)` → **Save**. Dopo un minuto l'app è online all'indirizzo sopra.

---

## Aggiornamenti del database
- **Aggiornamento 5** (link personale del territorio e riconsegna): esegui una volta [`supabase/aggiornamento_5.sql`](supabase/aggiornamento_5.sql), dopo il 4.
- **Aggiornamento 4** (registro delle uscite e statistiche): esegui una volta [`supabase/aggiornamento_4.sql`](supabase/aggiornamento_4.sql).
- **Aggiornamento 3** (civici "non visitare"): [`supabase/aggiornamento_3.sql`](supabase/aggiornamento_3.sql).
- **Aggiornamento 2** (percentuale di civici verificati): esegui una volta [`supabase/aggiornamento_2.sql`](supabase/aggiornamento_2.sql) nell'SQL Editor.

---

## Uso

**Invitare una persona**: Supabase → Authentication → Users → Invite user. Al primo accesso compare nella sezione *Persone* dell'app, dove le dai un nome.

**Creare i territori (admin)**
- *Territorio a mano*, due modi:
  - **Scegli gli isolati**: tocchi gli isolati (tratteggiati sulla mappa) per includerli o toglierli; la barra in alto conta isolati e campanelli e diventa verde dentro la forbice. *Crea* unisce gli isolati in un unico confine lungo le strade.
  - **A mano libera**: clicchi i vertici sulla mappa, doppio clic o *Chiudi* per finire.
- Correggere un territorio: nel dettaglio, **Modifica isolati** (tocchi per aggiungere/togliere isolati, anche presi dai territori vicini, che ricalcolano da soli il loro confine; quelli rimasti vuoti vengono eliminati) oppure **A mano libera** (trascini i punti del confine).
- *Divisione automatica per isolati*: imposti la forbice di campanelli (default 50–80), premi *Disegna l'area da dividere* e tracci il contorno della zona (es. tutta Marina Romea). L'app compone i territori unendo isolati interi che confinano lungo un lato (sezioni di censimento Istat), divide in strisce solo gli isolati che superano il massimo, e li numera da nord a sud. Ogni territorio è un pezzo unico, senza altri territori in mezzo. I confini seguono le strade. Il vecchio metodo a numero fisso di territori è sotto *Metodo semplice*.
- Ogni territorio mostra (e stampa) la descrizione delle vie con i numeri, es. *Viale Italia dispari 1–45 · pari 2–40*.
- Cliccando un territorio nella tabella vedi l'elenco dei civici e lo assegni a una persona.

**Censire i campanelli**: si clicca un civico sulla mappa oppure si usa l'elenco del territorio e si scrive il numero. I civici con la scritta *stimato* hanno ancora il valore automatico (1, o il numero di appartamenti se presente su OpenStreetMap).

**Modificare i confini (admin)**: apri un territorio → *Modifica confini*. Trascini i punti bianchi, tocchi un punto per toglierlo, trascini i punti piccoli arancioni per aggiungerne. Con *Salva* i civici che entrano passano al territorio; quelli che escono vanno al territorio vicino che li contiene, altrimenti restano liberi.

**Spostare un singolo civico (admin)**: tocchi il civico sulla mappa e scegli il territorio dal menu.

**Senza rete**: l'app si apre anche offline con gli ultimi dati scaricati e le zone di mappa già viste. I campanelli inseriti senza rete restano sul telefono e vengono inviati da soli appena torna la connessione (in alto compare "Offline · N da inviare"). Creare, modificare o eliminare territori richiede la rete. Prima di uscire conviene aprire il proprio territorio con la rete, così dati e mappa restano salvati.

**Stima iniziale dei campanelli**: finché un civico non viene verificato a mano, il numero di campanelli è stimato. Per ogni sezione di censimento Istat (gruppi di pochi isolati) si conosce il numero di abitazioni; il job mensile lo distribuisce sui civici della sezione pesando ogni civico con la dimensione dell'edificio in cui si trova (superficie × piani, da OpenStreetMap), con almeno 1 campanello per civico; i civici delle sezioni dove l'Istat non conta abitazioni (porto, zone industriali, spiagge) restano a 0. Le abitazioni contano anche le seconde case (importante al mare); per usare le famiglie residenti crea la variabile `STIMA_CAMPANELLI` = `famiglie` (oppure `nessuna` per disattivare). Dati sezioni: `dati/sezioni_039014.json`, ricavato da Istat — Basi territoriali 2021 (R08_21), licenza CC BY 4.0. I campanelli verificati a mano non vengono mai sovrascritti.

**Confine e zone disabitate**: la mappa mostra il confine della congregazione (linea tratteggiata, `dati/confine_congregazione.json`, dalla mappa ufficiale) e un retino grigio sulle zone dove non risultano abitazioni: le aree a più di 60 m da ogni civico con campanelli (`dati/zone_disabitate.json`, calcolato dai civici e dalla stima Istat). Se i file mancano, la mappa resta come prima.

**Solo il territorio della congregazione**: con il confine presente, fuori dal confine la mappa è sbiadita, non si può uscire dalla zona e i civici esterni non si vedono né si trovano con la ricerca (restano nel database, per l'aggiornamento mensile).

**Satellite**: il pulsante con i due livelli a destra passa dalla mappa stradale alle foto satellitari (Esri World Imagery, con i nomi delle strade) e viceversa; la scelta resta sul dispositivo.

**Importare una divisione già pronta**: *Actions → Importa proposta territori* carica i territori di `dati/proposta_territori.json`. Lanciala prima senza spuntare *esegui* (prova: scrive solo nel log cosa farebbe), poi con *esegui*. I territori attuali rimasti senza civici vengono eliminati, tranne quelli con uscite nel registro (opzione *elimina_vuoti*).

**Cerca**: in alto nel pannello scrivi una via (anche senza accenti, es. "liberta") e scegli il risultato: la mappa ci va e cerchia i suoi civici. Con via e numero ("Viale Italia 12", "12/A") va dritto al civico e ti dice in che territorio è. Funziona anche offline sui dati salvati.

**Registro delle uscite (admin)**: nel dettaglio di un territorio, *Assegna* (nome e data) quando qualcuno lo prende. Poi **📤 Invia il link**: la persona riceve (WhatsApp o altro) un link personale che apre solo quel territorio, con mappa, elenco dei civici e campanelli da segnare, e il pulsante **Riconsegna il territorio** (con note facoltative). La riconsegna scrive la data di rientro nel registro e nelle statistiche; dopo, il link resta in sola lettura. *Segna rientro* resta per chi riconsegna a voce. Sulle schede compare lo stato (in uscita, rientrato da…, mai lavorato, fermo da oltre un anno).

**Registro (admin)**: nella finestra 📊, scheda *Registro*: tabella di tutte le uscite (territorio, persona, data uscita, data rientro, giorni, note), modificabile direttamente nelle celle, con filtro, ordinamento, aggiunta di righe ed *Esporta Excel*. **Importa da Excel/CSV** carica lo storico: si scelgono le colonne (territorio per nome o numero, persona, uscita, rientro, note); date come 31/12/2024, 31-12-24 o 2024-12-31; righe doppie, date impossibili e territori non riconosciuti vengono saltati e segnalati.

**Statistiche (admin)**: pulsante 📊 in alto. Uscite per mese, quanto resta fuori un territorio, tempo medio con una persona, copertura degli ultimi 12 mesi, tempo per lavorare tutti i territori, territori da assegnare per primi, uscite aperte da più di 4 mesi, tabella dei territori ordinabile (uscite totali, ultimi 12 mesi, tempo medio, fermo da…) e tabella per persona. *Esporta Excel* scarica tutto.

**Navigatore**: ogni territorio ha l'icona 🧭 e, nel dettaglio, il pulsante *Google Maps* (su iPhone anche *Mappe di Apple*) che apre il navigatore verso il civico più centrale del territorio. Toccando un civico sulla mappa, *Portami qui* porta a quel civico.

**Esporta KML**: scheda *Dati* → *Esporta KML* scarica tutti i territori (confini, nomi, colori; civici, campanelli e stato dell'uscita nella descrizione) più il confine della congregazione. In Google My Maps: *Aggiungi livello → Importa*; si apre anche con Google Earth.

**Altre fonti di civici**: *Importa civici → CSV* accetta l'estratto ANNCSU o qualsiasi CSV con via, numero, latitudine e longitudine in gradi decimali.

---

## Note tecniche
- `index.html` + `app.js`: app statica (Leaflet, supabase-js; librerie in `vendor/`, nessun CDN).
- `supabase/schema.sql`: tabelle `profili`, `territori`, `civici`, regole RLS e funzioni `imposta_campanelli`, `assegna_civici`, `importa_civici`, `riepilogo_territori`. Si può rieseguire.
- `scripts/aggiorna_civici.py`: aggiornamento da Overpass (solo libreria standard Python).
- `.github/workflows/mantieni-attivo.yml`: due letture a settimana per evitare la pausa dei progetti gratuiti Supabase.
- I civici non vengono mai cancellati in automatico: un civico sparito da OSM resta nel database.
- Le email di accesso usano il server di posta di Supabase, che sul piano gratuito ha un limite basso di invii orari. Se serve si collega un SMTP proprio in Authentication → Emails.
