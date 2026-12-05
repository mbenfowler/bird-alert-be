/**
 * Each state's usual daily eBird checklists (lib/stateActivity), so the HQ desk can judge a chase
 * against how many birders that state has. Refreshed every four weeks.
 */
exports.up = async function (knex) {
  await knex.schema.createTable('state_activity', (table) => {
    table.string('state', 16).primary()
    table.integer('checklists').notNullable()
    table.timestamp('fetched_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  })
}
exports.down = async function (knex) {
  await knex.schema.dropTable('state_activity')
}
