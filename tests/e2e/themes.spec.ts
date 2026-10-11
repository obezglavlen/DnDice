import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import { browserRoom } from '../helpers/server.js';
async function setup(page:import('@playwright/test').Page){
  expect((await page.request.post('/api/session',{data:{displayName:'Theme GM'}})).ok()).toBeTruthy();
  const{snapshot}=await browserRoom(page.request,'Theme '+randomUUID().slice(0,6));await page.goto(`/rooms/${snapshot.room.id}`);return snapshot.room.id;
}
test('structural themes change control shape and survive reload',async({page})=>{
  await setup(page);await page.getByTestId('theme-select').selectOption('parchment');
  const parchment=await page.getByTestId('roll-submit').evaluate(el=>({radius:getComputedStyle(el).borderRadius,color:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).border}));
  await page.getByTestId('roll-expression').fill('d20+3');
  await page.getByTestId('roll-mode').selectOption('advantage');
  await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','settled',{timeout:10000});
  await expect(page.locator('canvas[data-renderer="three-webgl2"]')).toBeVisible();
  await page.screenshot({path:test.info().outputPath('parchment-desktop.png'),fullPage:true});
  await page.getByTestId('theme-select').selectOption('obsidian');
  const obsidian=await page.getByTestId('roll-submit').evaluate(el=>({radius:getComputedStyle(el).borderRadius,color:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).border}));
  expect(obsidian).not.toEqual(parchment);expect(obsidian.radius).not.toBe(parchment.radius);
  await page.screenshot({path:test.info().outputPath('obsidian-desktop.png'),fullPage:true});
  await page.reload();await expect(page.getByTestId('theme-select')).toHaveValue('obsidian');
});
test('mobile tabs expose all tools without horizontal overflow',async({page})=>{
  await page.setViewportSize({width:390,height:844});await setup(page);
  await page.getByRole('button',{name:'Rolls',exact:true}).click();await expect(page.getByTestId('roll-expression')).toBeVisible();
  await page.getByRole('button',{name:'Session',exact:true}).click();await expect(page.getByTestId('initiative-name')).toBeVisible();
  await page.getByRole('button',{name:'Character',exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
  await page.getByRole('button',{name:'Rolls',exact:true}).click();
  await page.getByTestId('roll-expression').fill('d100+1d4+1d8+1d10+1d12+1d20');
  await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase','settled',{timeout:10000});
  await expect(page.locator('canvas[data-renderer="three-webgl2"]')).toBeVisible();
  for(const theme of ['parchment','obsidian']){
    await page.getByTestId('theme-select').selectOption(theme);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
    await page.screenshot({path:test.info().outputPath(`${theme}-mobile.png`),fullPage:true});
  }
});
test('reduced motion preserves receipts without moving 3D dice',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});await setup(page);
  await page.getByTestId('roll-expression').fill('d20+3');await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('roll-card')).toHaveCount(1);
  await expect(page.locator('[data-phase="rolling"]')).toHaveCount(0);
  await expect(page.locator('canvas[data-renderer="three-webgl2"]')).toHaveCount(0);
});
test('all five personal themes change shapes and colors on desktop and mobile', async ({ page }) => {
  await setup(page);
  await page.getByTestId('roll-expression').fill('d20');
  await page.getByTestId('roll-submit').click();
  await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase', 'settled', { timeout: 10000 });
  const shapes = new Set<string>(), colors = new Set<string>();
  for (const theme of ['parchment', 'obsidian', 'verdant', 'arcane', 'frost']) {
    await page.getByTestId('theme-select').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.getByTestId('dice-tray')).toHaveAttribute('data-phase', 'settled');
    await expect(page.locator('canvas[data-renderer="three-webgl2"]')).toBeVisible();
    const result = await page.getByTestId('roll-submit').evaluate(el => ({
      radius: getComputedStyle(el).borderRadius,
      color: getComputedStyle(el).backgroundColor,
    }));
    shapes.add(result.radius); colors.add(result.color);
    await page.screenshot({ path: test.info().outputPath(`${theme}-desktop.png`), fullPage: true });
  }
  expect(shapes.size).toBe(5); expect(colors.size).toBe(5);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['parchment', 'obsidian', 'verdant', 'arcane', 'frost']) {
    await page.getByTestId('theme-select').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${theme}-mobile.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload(); await expect(page.getByTestId('theme-select')).toHaveValue('frost');
});
