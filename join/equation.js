export const equationError = "Please write one differential equation, for example y'' + 4y = sin 2x";

// This is a notation check for the form. A student's course can use variables
// and derivative notation beyond what the graphing app can currently parse.
export function courseEquation(value) {
  if (typeof value !== 'string') return '';
  const text=value.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').trim();
  const length=Array.from(text).length;
  if (length<5 || length>300) return '';
  const notation=text.normalize('NFD');
  const differential=/(?:^|[^\p{L}_])(?:\p{L}\s*)?d\s*[xyt](?![\p{L}_])/u;
  const operator=/(?:^|[^\p{L}_])(?:[a-z])?D(?=$|[^A-Za-z]|[A-Za-z](?![A-Za-z])|sin\b|cos\b|exp\b)/u;
  const derivative=/['"\u2018\u2019\u201c\u201d\u2032-\u2037\u2057]|d\s*(?:\^\s*\{?\d|[2-9]\s*\p{L}|[\u00b2\u00b3])|\p{L}\s*\^\s*\{?\s*\(\s*(?:n|\d+)\s*\)|\\d?dot\s*\{?\s*\p{L}|\p{L}[\u0307\u0308]/u;
  const hasDerivative=differential.test(notation) || operator.test(notation) || derivative.test(notation);
  return hasDerivative && (/=|d\s*x/i.test(notation)) ? text : '';
}
