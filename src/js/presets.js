// Text presets for the auto-fill button. Words come from the reference
// litany list in "Concept design/ims/litany_xenomortis.txt".
export const LITANY = [
  'PURGE', 'HATE', 'HONOUR', 'ORDO', 'XENOS', 'XENO', 'MORTIS', 'PURIFY', 'EXTERMINATUS', 'EXTERMINATE',
  'ALIEN', 'INQUISITION', 'CLEANSE', 'WAR', 'UNCLEAN', 'MUTANT', 'LOYAL AU MORT', 'GATHER', 'WITCH', 'HERETIC',
  'AT', 'MARTYR', 'DOMINUS', 'FORTIS', 'MAJORA', 'VOX', 'TENEBRIS', 'INDOMITUS', 'SPECTRUS', 'TALONSTRIKE',
  'GRAVIS', 'REX', 'HUNT', 'VICT', 'TITANICUS', 'AVE DOMINUS NOX', 'OVERKILL', 'TERRA', 'ERRANT', 'KILL', 'SANGUIN',
];

export const PRESETS = [
  { id: 'litany-random', name: 'Litany Xenomortis (shuffled)', words: LITANY, shuffle: true },
  { id: 'litany-order', name: 'Litany Xenomortis (in order)', words: LITANY, shuffle: false },
  { id: 'short', name: 'Short words only', words: LITANY.filter((w) => w.length <= 5), shuffle: true },
  { id: 'purge', name: 'Purge · Hate · Honour', words: ['PURGE', 'HATE', 'HONOUR'], shuffle: false },
  { id: 'ordo', name: 'Ordo Xenos', words: ['ORDO', 'XENOS'], shuffle: false },
];
