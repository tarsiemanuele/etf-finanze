/* ETF — dati iniziali: ambiti e Budget 2027 (versione definitiva del 30/12/2026). */
window.ETF_SEED = (function () {
  const r = (v, j) => [j === undefined ? v : j].concat(Array(11).fill(v));
  const ambiti = [
    // entrate
    ['stipendio', 'Stipendio netto', 'entrata', 1],
    ['rimborsi', 'Rimborsi salute', 'entrata', 2],
    ['bonus', 'Bonus', 'entrata', 3],
    ['tredicesima', 'Tredicesima', 'entrata', 4],
    ['quattordicesima', 'Quattordicesima', 'entrata', 5],
    ['altra_entrata', 'Altro', 'entrata', 6],
    // fisse (addebito automatico)
    ['casa', 'Casa (metà)', 'fissa', 10],
    ['tata', 'Tata (metà)', 'fissa', 11],
    ['asilo', 'Asilo (metà)', 'fissa', 12],
    ['auto', 'Auto (Arval)', 'fissa', 13],
    ['finanziamento', 'Finanziamento', 'fissa', 14],
    ['rata_ade', 'Rata Agenzia Entrate', 'fissa', 15],
    ['allarme', 'Allarme (metà)', 'fissa', 15],
    ['assicurazione', 'Assicurazione', 'fissa', 16],
    ['telefono', 'Telefono', 'fissa', 17],
    ['canone', 'Canone conto', 'fissa', 18],
    ['amex', 'AMEX', 'fissa', 19],
    // variabili
    ['shopping', 'Shopping', 'variabile', 20],
    ['ristoranti', 'Ristoranti', 'variabile', 21],
    ['spesa', 'Spesa alimentare', 'variabile', 22],
    ['trasporti', 'Trasporti', 'variabile', 23],
    ['salute', 'Salute', 'variabile', 24],
    ['sport', 'Sport', 'variabile', 25],
    ['abbonamenti', 'Abbonamenti', 'variabile', 26],
    ['barbiere', 'Barbiere', 'variabile', 27],
    ['altro', 'Altro', 'variabile', 28],
    // plafond e risparmio
    ['plafond', 'Plafond risparmio', 'plafond', 30],
    ['risparmio', 'Risparmio', 'risparmio', 31],
  ];
  const budget2027 = {
    stipendio: [2950, 2950, 2940, 2940, 2940, 2940, 2940, 2940, 2940, 2940, 2940, 3050],
    rimborsi: r(225, 500),            // gennaio arretrati 500, poi 90% di Salute (250)
    bonus: [0, 0, 3000, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    tredicesima: [0, 0, 0, 0, 0, 0, 3050, 0, 0, 0, 0, 0],
    quattordicesima: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3050],
    altra_entrata: r(0),
    casa: r(650, 0),
    tata: r(200, 0),
    asilo: r(233.5),                  // 467 / 2 (addebito pieno il giorno 11, metà la rimborsa Sofia)
    auto: r(568.52),                  // canone Arval (giorno 4)
    finanziamento: r(254.99),         // Younited (giorno 4)
    rata_ade: r(68),
    allarme: r(31.96),                // Verisure 63,92 / 2 (giorno 4)
    assicurazione: r(24.13),
    telefono: r(16),
    canone: r(4),
    amex: [900, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    shopping: [200, 200, 300, 300, 300, 300, 300, 300, 300, 300, 300, 300],
    ristoranti: r(400),
    spesa: r(150),
    trasporti: r(366.67),             // benzina 150 + UnipolMove 100 + taxi/parcheggi 100 + extra Arval 16,67
    salute: r(250),
    sport: r(100),
    abbonamenti: r(80),
    barbiere: r(60),
    altro: r(0),
    plafond: r(500),
    risparmio: r(0),
  };
  return { ambiti, budget2027, saldoIniziale: 11700, dataSaldo: '2027-01-01' };
})();
