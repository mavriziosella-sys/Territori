// Incolla qui i due valori del tuo progetto Supabase
// (Supabase > Project Settings > API: "Project URL" e chiave "anon public").
// La chiave anon è pensata per stare nel browser: i dati sono protetti dalle regole del database.
window.TERRITORI_CONFIG = {
  supabaseUrl: 'https://qfkirgdfiiibozfextmh.supabase.co',
  supabaseAnonKey: 'sb_publishable_WCCoBGOaP4tfWTYlAGXGBQ_IRbAsSnC',
  // true = nessun login, chiunque abbia il link può modificare (serve anche supabase/modalita_aperta.sql)
  senzaLogin: true,
  comuneIstat: '039014', // Ravenna: codice Istat per i dati delle sezioni (dati/sezioni_<codice>.json)
  centroIniziale: [44.519, 12.279], // Marina Romea
  zoomIniziale: 15
};
