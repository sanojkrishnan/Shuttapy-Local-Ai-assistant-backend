/**
 * Request one extra row so the UI can show Next without a count query.
 * @param {import("mongoose").Query} query A query with a stable sort order.
 * @param {{page:number,limit:number}} options Validated one-based pagination.
 * @returns {Promise<{items:Array,page:number,more:boolean}>}
 */
module.exports = async function paginate(query, { page, limit }) {
  const rows = await query
    .skip((page - 1) * limit)
    .limit(limit + 1)
    .lean();
  return { items: rows.slice(0, limit), page, more: rows.length > limit };
};
