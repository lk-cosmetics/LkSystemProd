export const TUNISIA_GOVERNORATES = [
  'Nabeul',
  'Gafsa',
  'Sfax',
  'Tunis',
  'Bizerte',
  'Jendouba',
  'Tozeur',
  'Tataouine',
  'Kef',
  'Sidi Bouzid',
  'Manouba',
  'Beja',
  'Gabès',
  'Zaghouan',
  'Ariana',
  'Kairouan',
  'Monastir',
  'Mahdia',
  'Siliana',
  'Ben Arous',
  'Medenine',
  'Kasserine',
  'Sousse',
  'Kebili',
] as const;

export const TUNISIA_GOVERNORATE_OPTIONS = TUNISIA_GOVERNORATES.map(name => ({
  label: name,
  value: name,
}));

/** Cities of a company or an employee, spelled the way the company API expects them. */
export const TUNISIA_CITY_OPTIONS = [
  'Ariana', 'Béja', 'Ben Arous', 'Bizerte', 'Gabès', 'Gafsa', 'Jendouba', 'Kairouan',
  'Kasserine', 'Kebili', 'Kef', 'Mahdia', 'Manouba', 'Medenine', 'Monastir', 'Nabeul',
  'Sfax', 'Sidi Bouzid', 'Siliana', 'Sousse', 'Tataouine', 'Tozeur', 'Tunis', 'Zaghouan',
].map(name => ({ label: name, value: name }));
