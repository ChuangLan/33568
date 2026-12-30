// Asks the running server whether it can be replaced. deploy.sh pipes this file into the running
// container, so it also works when that container is older than this file.
//
// Exit codes: 0 = ready to switch, 10 = wait, 20 = the server does not answer

const base = `http://127.0.0.1:${process.env.PORT || 3001}`;
const headers = { 'x-admin-password': process.env.ADMIN_PASSWORD || 'admin33568' };

async function request(path, method) {
  let res;
  try {
    res = await fetch(base + path, { method, headers, signal: AbortSignal.timeout(5000) });
  } catch (err) {
    console.log(`server does not answer (${err.cause?.code ?? err.name})`);
    process.exit(20);
  }
  const isJson = res.headers.get('content-type')?.includes('application/json');
  return { status: res.status, body: isJson ? await res.json() : null };
}

function finish(activeGames) {
  console.log(activeGames === 0 ? 'no active games' : `waiting for ${activeGames} active game(s)`);
  process.exit(activeGames === 0 ? 0 : 10);
}

const update = await request('/api/admin/prepare-update', 'POST');
if (update.status === 200 && update.body) finish(update.body.ready ? 0 : update.body.activeGames);

// Versions from before prepare-update existed can only list their rooms
const list = await request('/api/admin/rooms', 'GET');
if (list.status === 200 && list.body) {
  finish(list.body.rooms.filter((r) => r.phase !== 'LOBBY' && r.phase !== 'MATCH_END').length);
}

console.log(`unexpected answer from the server (${update.status}, ${list.status})`);
process.exit(10);
