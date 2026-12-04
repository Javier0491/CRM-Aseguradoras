// Estado de la República según los dos primeros dígitos del código postal (rangos de SEPOMEX).
// Sirve para elegir el municipio correcto cuando el nombre se repite en varios estados.

const RANGOS = [
  [0, 16, "CIUDAD DE MEXICO"],
  [20, 20, "AGUASCALIENTES"],
  [21, 22, "BAJA CALIFORNIA"],
  [23, 23, "BAJA CALIFORNIA SUR"],
  [24, 24, "CAMPECHE"],
  [25, 27, "COAHUILA"],
  [28, 28, "COLIMA"],
  [29, 30, "CHIAPAS"],
  [31, 33, "CHIHUAHUA"],
  [34, 35, "DURANGO"],
  [36, 38, "GUANAJUATO"],
  [39, 41, "GUERRERO"],
  [42, 43, "HIDALGO"],
  [44, 49, "JALISCO"],
  [50, 57, "ESTADO DE MEXICO"],
  [58, 61, "MICHOACAN"],
  [62, 62, "MORELOS"],
  [63, 63, "NAYARIT"],
  [64, 67, "NUEVO LEON"],
  [68, 71, "OAXACA"],
  [72, 75, "PUEBLA"],
  [76, 76, "QUERETARO"],
  [77, 77, "QUINTANA ROO"],
  [78, 79, "SAN LUIS POTOSI"],
  [80, 82, "SINALOA"],
  [83, 85, "SONORA"],
  [86, 86, "TABASCO"],
  [87, 89, "TAMAULIPAS"],
  [90, 90, "TLAXCALA"],
  [91, 96, "VERACRUZ"],
  [97, 97, "YUCATAN"],
  [98, 99, "ZACATECAS"],
];

/** "45110" → "JALISCO" (null si no se reconoce). */
export function estadoDeCP(cp) {
  const n = Number(String(cp ?? "").trim().slice(0, 2));
  if (!Number.isFinite(n)) return null;
  return RANGOS.find(([a, b]) => n >= a && n <= b)?.[2] ?? null;
}
