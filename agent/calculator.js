const Decimal = require("decimal.js").clone({ precision: 48 });
const { AppError } = require("../utils/errors");

/** Parse arithmetic with normal precedence without evaluating JavaScript. */
function calculate(expression) {
  const text = expression
    .replace(/\u00d7/g, "*")
    .replace(/\u00f7/g, "/")
    .replace(/\u2212/g, "-");
  const tokens = text.match(/\d+(?:\.\d+)?|[()+\-*/]/g) || [];
  const invalid = () =>
    new AppError("Use numbers, parentheses and +, -, * or /.", 400);
  if (tokens.join("") !== text.replace(/\s/g, "") || tokens.length > 100)
    throw invalid();
  let position = 0;
  function factor() {
    const token = tokens[position++];
    if (token === "-") return factor().negated();
    if (token === "(") {
      const value = sum();
      if (tokens[position++] !== ")") throw invalid();
      return value;
    }
    if (!token || !/^\d/.test(token)) throw invalid();
    return new Decimal(token);
  }
  function product() {
    let value = factor();
    while (["*", "/"].includes(tokens[position])) {
      const operator = tokens[position++];
      const right = factor();
      if (operator === "/" && right.isZero())
        throw new AppError("Division by zero is undefined.", 400);
      value = operator === "*" ? value.times(right) : value.div(right);
    }
    return value;
  }
  function sum() {
    let value = product();
    while (["+", "-"].includes(tokens[position])) {
      const operator = tokens[position++];
      const right = product();
      value = operator === "+" ? value.plus(right) : value.minus(right);
    }
    return value;
  }
  const result = sum();
  if (position !== tokens.length || !result.isFinite()) throw invalid();
  return result.toString();
}
module.exports = { calculate };
