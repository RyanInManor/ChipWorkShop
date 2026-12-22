/**
 * Q47：演示模式（上课投屏）开着时，两样会打断上课的东西要憋住——
 *  1. 宠物惊喜卡片（PetOverlay）：平时成就解锁 / 升级会从右下角飘卡，上课时不弹；
 *  2. 待机风景（IdleScenery）：平时 5 分钟不动就出全屏风景，上课时不进。
 * 退出演示后恢复原来的行为（卡片的队列还留着，出去以后照常放）。
 *
 * 纯逻辑测 idleLogic 的守卫；两个组件的接线用源码检查钉住（照 q47-buzzer-pin 的做法）。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mustLeaveIdle, shouldEnterIdle, type IdleGuards } from '../src/idle/idleLogic';

const idleSrc = readFileSync(join(__dirname, '..', 'src', 'idle', 'IdleScenery.tsx'), 'utf8');
const petSrc = readFileSync(join(__dirname, '..', 'src', 'pet', 'PetOverlay.tsx'), 'utf8');

const clean: IdleGuards = { held: false, confirming: false, flashBusy: false };

describe('待机守卫：演示模式开着不进待机', () => {
  test('到点了但演示开着 → 不进', () => {
    expect(shouldEnterIdle(300_000, 300_000, { ...clean, present: true })).toBe(false);
    expect(shouldEnterIdle(400_000, 300_000, { ...clean, present: true })).toBe(false);
  });

  test('演示没开 → 照原来的规矩进', () => {
    expect(shouldEnterIdle(300_000, 300_000, { ...clean, present: false })).toBe(true);
    expect(shouldEnterIdle(300_000, 300_000, clean)).toBe(true);
  });

  test('已经在待机里时演示开了 → 立刻退出去', () => {
    expect(mustLeaveIdle({ ...clean, present: true })).toBe(true);
    expect(mustLeaveIdle(clean)).toBe(false);
  });
});

describe('组件接线：两处都认演示开关', () => {
  test('IdleScenery 的守卫里现查 presentOn()，待机中演示一开就退', () => {
    expect(idleSrc).toMatch(/present: presentOn\(\)/);
    expect(idleSrc).toMatch(/subscribePresent/);
  });

  test('PetOverlay 出卡前查演示开关（演示开着憋住，不弹卡）', () => {
    expect(petSrc).toMatch(/usePresentOn/);
    // 卡片显示 / 停留计时两处都要把「演示憋着」和「烧录舱憋着」放在一起判
    expect(petSrc).toMatch(/presentHold/);
    expect(petSrc).toMatch(/dockHold || presentHold/);
  });
});
