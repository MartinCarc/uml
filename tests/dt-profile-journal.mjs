import assert from 'node:assert/strict';
import { database, seed, sql } from './sponsors-support.mjs';

const db = await database();
const migration = sql('supabase/migrations/20261229_dt_profile_journal.sql');
await db.exec(migration);
await db.exec(migration);
const { sid, clubs, league, cup, championship } = await seed(db);
async function user(name) {
  return (await db.query("insert into auth.users values (gen_random_uuid(),'{}',$1) returning id", [name + '@test.local'])).rows[0].id;
}
const previous = await user('anterior'), current = await user('actual'), stranger = await user('visitante');
async function assign(id, club) {
  await db.query('update season_teams set manager_id=$1 where season_id=$2 and club_id=$3', [id, sid, club]);
}
await assign(previous, clubs[0]);
await assign(previous, clubs[8]);
const assignment = (await db.query('select id from season_teams where season_id=$1 and club_id=$2', [sid, clubs[0]])).rows[0].id;
await db.query("update audit_log set created_at='2026-12-01' where target_id=$1", [assignment]);
await assign(current, clubs[0]);
await assign(current, clubs[1]);
await db.query("update audit_log set created_at='2026-12-15' where target_id=$1 and details->'after'->>'manager_id'=$2", [assignment, current]);
await db.query("update audit_log set created_at='2026-12-01' where target_id=(select id::text from season_teams where club_id=$1 and season_id=$2) and details->'after'->>'manager_id'=$3", [clubs[8], sid, previous]);

async function match(competition, home, away, at, simulator, stage) {
  return (await db.query(`insert into matches(competition_id,home_club_id,away_club_id,home_goals,away_goals,played_at,simulator_id,status,stage)
    values($1,$2,$3,2,0,$4,$5,'played',$6) returning id`, [competition, home, away, at, simulator, stage])).rows[0].id;
}
const oldMatch = await match(league, clubs[0], clubs[5], '2026-12-10', current, 'league');
const newMatch = await match(league, clubs[0], clubs[5], '2026-12-20', previous, 'league');
const final = await match(cup, clubs[0], clubs[5], '2026-12-21', previous, 'final');
const promoted = await match(championship, clubs[8], clubs[9], '2026-12-22', null, 'league');
await db.query("update competitions set status='finished',champion_club_id=$1 where id=$2", [clubs[0], cup]);
await db.query("update competitions set status='finished',champion_club_id=$1 where id=$2", [clubs[8], championship]);
const profile = async id => (await db.query('select uml_dt_profile($1) as profile', [id])).rows[0].profile;
const old = await profile(previous), updated = await profile(current);
assert.deepEqual(old.directed.map(m => m.id), [promoted, oldMatch]);
assert.deepEqual(updated.directed.map(m => m.id), [final, newMatch]);
assert.equal(old.assignments.find(a => a.club_id === clubs[0]).current_manager, false);
assert.equal(updated.assignments.find(a => a.club_id === clubs[0]).current_manager, true);
assert.equal(old.simulated.reduce((total, c) => total + c.total, 0), 2);
assert.deepEqual(old.honours.map(h => h.award).sort(), ['promotion','title']);
assert.equal(updated.honours[0].competition_id, cup);
assert.equal('budget' in updated.assignments[0], false);

await db.exec('grant usage on schema auth to authenticated; grant select on season_teams to authenticated');
await db.exec('set role authenticated');
await db.query("select set_config('test.uid',$1,false)", [current]);
await db.query("insert into dt_private_notes(season_id,title,body) values ($1,'Plan','Nota exclusiva')", [sid]);
assert.equal((await db.query('select title from dt_private_notes')).rows[0].title, 'Plan');
await assert.rejects(() => db.query('insert into dt_private_notes(author_id,season_id,title,body) values ($1,$2,$3,$4)', [previous,sid,'Falsa','Prueba']), /permission denied/);
await assert.rejects(() => db.query("insert into dt_private_notes(season_id,title,body) values ($1,'  ','Nota')", [sid]), /check constraint/);
await db.query("select set_config('test.uid',$1,false),set_config('test.admin','true',false)", [stranger]);
assert.equal((await db.query('select * from dt_private_notes')).rows.length, 0);
assert.equal(JSON.stringify(await profile(current)).includes('Nota exclusiva'), false);
await assert.rejects(() => db.query("insert into dt_private_notes(season_id,title,body) values ($1,'Nota','Sin club')", [sid]), /row-level security/);
await db.exec('reset role; set role anon');
await assert.rejects(() => db.query('select * from dt_private_notes'), /permission denied/);
assert.equal((await profile(current)).directed.length, 2);
console.log('PASS: DT changes and attribution, simulator totals, titles and direct promotion, profile payload and note privacy (including other admins and guests).');
await db.close();
