import{test,expect,type Page}from'@playwright/test';
import{randomUUID}from'node:crypto';
import { browserRoom } from '../helpers/server.js';
async function setup(page:Page){
  await page.request.post('/api/session',{data:{displayName:'Dice GM'}});
  const{snapshot}=await browserRoom(page.request,'Dice '+randomUUID().slice(0,6));await page.goto(`/rooms/${snapshot.room.id}`);return snapshot.room.id;
}
test('real Three.js mesh motion settles on accepted dice faces',async({page})=>{
  const id=await setup(page);await page.getByTestId('roll-expression').fill('2d6+3');await page.getByTestId('roll-submit').click();
  const tray=page.getByTestId('dice-tray');await expect(tray).toHaveAttribute('data-phase','rolling');
  const canvas=page.locator('canvas[data-renderer="three-webgl2"]');await expect(canvas).toBeVisible();
  expect(await canvas.evaluate(el=>!!(el as HTMLCanvasElement).getContext('webgl2'))).toBeTruthy();
  await page.screenshot({path:test.info().outputPath('dice-tumble.png'),fullPage:true});
  await expect(tray).toHaveAttribute('data-phase','settled',{timeout:10000});
  const history=await(await page.request.get(`/api/rooms/${id}/rolls`)).json();expect(history).toHaveLength(1);
  expect(JSON.parse((await tray.getAttribute('data-faces'))!)).toEqual(history[0].dice.map((die:{value:number})=>die.value));
  await page.screenshot({path:test.info().outputPath('dice-settled.png'),fullPage:true});
});
test('animation replay does not reroll or duplicate history',async({page})=>{
  const id=await setup(page);let requests=0;page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith(`/rooms/${id}/rolls`))requests++;});
  await page.getByTestId('roll-expression').fill('d20+1');await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','settled',{timeout:10000});
  const receiptId=await page.getByTestId('roll-card').getAttribute('data-roll-id');
  await page.getByTestId('roll-card').getByRole('button',{name:/Replay/i}).click();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','rolling');
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','settled',{timeout:10000});
  expect(requests).toBe(1);await expect(page.getByTestId('roll-card')).toHaveCount(1);expect(await page.getByTestId('roll-card').getAttribute('data-roll-id')).toBe(receiptId);
  await page.getByRole('button',{name:'← Journal',exact:true}).click();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.goto(`/rooms/${id}`);
  await expect(page.getByTestId('roll-card')).toHaveCount(1);
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','idle');
  await expect(page.locator('canvas')).toHaveCount(0);
});
test('unsupported WebGL falls back without losing the accepted receipt',async({page})=>{
  await page.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,type:string,...args:any[]):any{if(type==='webgl2'||type==='webgl'||type==='experimental-webgl')return null;return(original as(...args:any[])=>any).call(this,type,...args);} as typeof original;});
  await setup(page);await page.getByTestId('roll-expression').fill('d20');await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('roll-card')).toHaveCount(1);await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','fallback');
  await page.getByTestId('roll-submit').click();await expect(page.getByTestId('roll-card')).toHaveCount(2);
});
test('lost WebGL context preserves results and subsequent rolls',async({page})=>{
  await setup(page);await page.getByTestId('roll-expression').fill('d20');await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','settled',{timeout:10000});
  const lost=await page.locator('canvas').evaluate(el=>{
    const extension=(el as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if(!extension)return false;extension.loseContext();return true;
  });
  expect(lost).toBeTruthy();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','fallback');
  await expect(page.getByTestId('roll-card')).toHaveCount(1);
  await page.getByTestId('roll-submit').click();await expect(page.getByTestId('roll-card')).toHaveCount(2);
});
test('larger tray fits desktop and mobile without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page);
  await page.getByTestId('roll-expression').fill('d20');
  await page.getByTestId('roll-submit').click();
  await expect(page.locator('.dice-tray-canvas')).toBeVisible();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase', 'settled', { timeout: 10000 });
  expect(await page.locator('.dice-tray-canvas').evaluate(el => el.getBoundingClientRect().height)).toBe(280);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('.dice-tray-canvas').evaluate(el => el.getBoundingClientRect().height)).toBe(260);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('canvas[data-renderer="three-webgl2"]')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('larger-die-mobile.png'), fullPage: true });
});
