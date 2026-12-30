# ETF · Emanuele Tarsi Finanze

App personale (PWA) per monitorare il budget 2027: uscite, entrate, spese condivise, spostamenti di budget, KPI ed export Excel.

- Statica in `public/`, pubblicata su Vercel.
- Dati su Supabase (progetto `etf-finanze`), protetti da RLS: ogni riga è visibile solo al proprietario.
- Al primo accesso carica gli ambiti e il Budget 2027 da `public/seed.js`.
