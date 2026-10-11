import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { browserRoom } from '../helpers/server.js';
const BASE='http://127.0.0.1:5173';
test('GM-only roll and private note never appear to another player', async ({ browser }) => {
  const gm=await browser.newContext({baseURL:BASE}), author=await browser.newContext({baseURL:BASE}), outsider=await browser.newContext({baseURL:BASE});
  try {
    for (const [context,displayName] of [[gm,'Secret GM'],[author,'Secret Author'],[outsider,'Other Player']] as const) expect((await context.request.post('/api/session',{data:{displayName}})).ok()).toBeTruthy();
    const {snapshot,inviteUrl}=await browserRoom(gm.request,'Private table '+randomUUID().slice(0,6)); const id=snapshot.room.id;
    const token=new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get('invite');
    for(const context of [author,outsider]) expect((await context.request.post('/api/rooms/join',{data:{token}})).ok()).toBeTruthy();
    const pages=await Promise.all([gm.newPage(),author.newPage(),outsider.newPage()]);
    await Promise.all(pages.map(page=>page.goto(`/rooms/${id}`)));
    await pages[1].getByTestId('roll-expression').fill('d20+7');
    await pages[1].getByTestId('roll-visibility').selectOption('gm');
    await pages[1].getByTestId('roll-submit').click();
    await expect(pages[0].getByTestId('roll-card')).toHaveCount(1); await expect(pages[1].getByTestId('roll-card')).toHaveCount(1); await expect(pages[2].getByTestId('roll-card')).toHaveCount(0);
    const history=await (await outsider.request.get(`/api/rooms/${id}/rolls`)).json(); expect(history).toEqual([]);
    await pages[1].getByTestId('private-note').fill('AUTHOR PRIVATE CONTENT'); await pages[1].getByTestId('private-note-save').click();
    await expect.poll(async()=> (await (await author.request.get(`/api/rooms/${id}/notes/me`)).json()).text).toBe('AUTHOR PRIVATE CONTENT');
    const foreignSnapshot=await (await outsider.request.get(`/api/rooms/${id}`)).json(); expect(JSON.stringify(foreignSnapshot)).not.toContain('AUTHOR PRIVATE CONTENT');
    await pages[2].reload(); await expect(pages[2].getByTestId('roll-card')).toHaveCount(0); await expect(pages[2].getByTestId('private-note')).toHaveValue('');
  } finally {await gm.close();await author.close();await outsider.close();}
});
test('players cannot forge GM actions or write another owner character',async({browser})=>{
  const gm=await browser.newContext({baseURL:BASE}),player=await browser.newContext({baseURL:BASE});
  try{
    await gm.request.post('/api/session',{data:{displayName:'Permission GM'}});await player.request.post('/api/session',{data:{displayName:'Permission Player'}});
    const {snapshot,inviteUrl}=await browserRoom(gm.request,'Permission '+randomUUID().slice(0,6));const id=snapshot.room.id;
    await player.request.post('/api/rooms/join',{data:{token:new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get('invite')}});
    const character=await(await gm.request.post('/api/characters',{data:{name:'Owned',ancestry:'',className:'',level:1,hp:10,maxHp:10,ac:10,speed:30,modifiers:{strength:2}}})).json();
    const {id:_id,ownerId:_ownerId,presets:_presets,...editable}=character;
    expect([403,404]).toContain((await player.request.patch(`/api/characters/${character.id}`,{data:{...editable,name:'Stolen',version:character.version}})).status());
    expect((await(await gm.request.get(`/api/characters/${character.id}`)).json()).name).toBe('Owned');
    expect((await player.request.patch(`/api/rooms/${id}/initiative`,{data:{version:0,action:{type:'next'}}})).status()).toBe(403);
    expect((await player.request.put(`/api/rooms/${id}/notes/shared`,{data:{text:'Forged',version:0}})).status()).toBe(403);
    expect((await player.request.post(`/api/rooms/${id}/invite/rotate`)).status()).toBe(403);
    const page=await player.newPage();await page.goto(`/rooms/${id}`);await expect(page.getByTestId('initiative-add')).toHaveCount(0);
  }finally{await gm.close();await player.close();}
});
test('rotated invitations reject new joins and archive rejects new rolls',async({browser})=>{
  const gm=await browser.newContext({baseURL:BASE}),player=await browser.newContext({baseURL:BASE});
  try{
    await gm.request.post('/api/session',{data:{displayName:'Archive GM'}});await player.request.post('/api/session',{data:{displayName:'New Player'}});
    const {snapshot,inviteUrl}=await browserRoom(gm.request,'Archive '+randomUUID().slice(0,6));const id=snapshot.room.id;
    const oldToken=new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get('invite');
    const rotated=await(await gm.request.post(`/api/rooms/${id}/invite/rotate`)).json();
    expect((await player.request.post('/api/rooms/join',{data:{token:oldToken}})).ok()).toBeFalsy();
    expect((await player.request.post('/api/rooms/join',{data:{token:new URLSearchParams(new URL(rotated.inviteUrl).hash.slice(1)).get('invite')}})).ok()).toBeTruthy();
    expect((await gm.request.post(`/api/rooms/${id}/archive`)).ok()).toBeTruthy();
    expect((await player.request.post(`/api/rooms/${id}/rolls`,{data:{expression:'d20',requestId:randomUUID()}})).ok()).toBeFalsy();
    expect((await player.request.get(`/api/rooms/${id}`)).ok()).toBeTruthy();
  }finally{await gm.close();await player.close();}
});
test('GM can delete archived room and live player loses controls', async ({ browser }) => {
  const gm = await browser.newContext({ baseURL: BASE });
  const player = await browser.newContext({ baseURL: BASE });
  try {
    await gm.request.post('/api/session', { data: { displayName: 'GM' } });
    await player.request.post('/api/session', { data: { displayName: 'Player' } });
    const { snapshot, inviteUrl } = await browserRoom(gm.request, 'Delete room test');
    const id = snapshot.room.id;
    await player.request.post('/api/rooms/join', { data: { token: new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get('invite') } });
    const a = await gm.newPage(), b = await player.newPage();
    await Promise.all([a.goto(`/rooms/${id}`), b.goto(`/rooms/${id}`)]);
    await a.getByText('Room & invitation controls').click();
    await expect(b.getByTestId('delete-room')).toHaveCount(0);
    a.once('dialog', dialog => dialog.accept());
    await a.getByRole('button', { name: 'Archive room' }).click();
    await expect(a.getByText(/This room is archived/)).toBeVisible();
    a.once('dialog', dialog => dialog.accept());
    await a.getByTestId('delete-room').click();
    await expect(a.getByText('This room was permanently removed.')).toBeVisible();
    await expect(b.getByText('This room was permanently removed.')).toBeVisible();
    await expect(b.getByTestId('roll-submit')).toHaveCount(0);
    expect((await gm.request.get(`/api/rooms/${id}`)).status()).toBe(404);
    expect((await player.request.get(`/api/rooms/${id}`)).status()).toBe(404);
  } finally { await gm.close(); await player.close(); }
});
