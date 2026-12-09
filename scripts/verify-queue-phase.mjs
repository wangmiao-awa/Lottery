// 验证视窗环「队列初相」算法
// 模型：S 个槽位，槽角 alpha；轮盘角 phi 每步前进 alpha；
//       槽位屏幕角 = (j*alpha + phi) mod 360；指针在 0°；
//       隐藏区 [150°,210°]，每步恰有一个槽位「跨过」210°（顺时针），该槽换新名。

// 换名阈值取隐藏区中点 180°（而非出口 210°）
// 理由：若在 210°（遮罩边界）换名，新名字会在刚露出的瞬间突变，产生 pop-in。
// 取中点则换名后仍有 30° 的不可见余量，视觉上无破绽。
const SWAP_AT = 180;

function simulate(N, S, C, h0) {
  const alpha = 360 / S;
  // 初始：槽 j 显示 roster[(h0 + j) mod N]
  let names = Array.from({ length: S }, (_, j) => (h0 + j) % N);
  let head = h0;
  let phi = 0;

  for (let step = 0; step < C; step++) {
    const phiPrev = phi;
    phi = (phi + alpha) % 360;

    // 找出这一步中屏幕角「跨过」SWAP_AT 的槽位
    let crossed = -1;
    for (let j = 0; j < S; j++) {
      const a0 = norm(j * alpha + phiPrev);
      const a1 = norm(j * alpha + phi);
      if (a0 < a1) {
        if (a0 < SWAP_AT && a1 >= SWAP_AT) crossed = j;
      } else {
        // 跨越 360° 回绕
        if (a0 < SWAP_AT || a1 >= SWAP_AT) crossed = j;
      }
    }
    if (crossed < 0) throw new Error(`step ${step}: 没有槽位跨过 ${SWAP_AT}°`);
    names[crossed] = head % N;
    head++;
  }

  // 指针槽：屏幕角 == 0
  let ptr = -1;
  for (let j = 0; j < S; j++) {
    const a = norm(j * alpha + phi);
    if (Math.abs(a) < 1e-9 || Math.abs(a - 360) < 1e-9) ptr = j;
  }
  if (ptr < 0) throw new Error('指针未对准任何槽位');
  return names[ptr];
}

const norm = (x) => ((x % 360) + 360) % 360;

// ---- 测试 ----
let fails = 0;

// 1) 每步恰好一次换名（上面已 throw 保证），并验证等变性
for (const N of [45, 50, 60]) {
  for (const S of [22, 18, 15]) {
    for (const C of [0, 1, 7, 55, 100, 137, 200]) {
      const k = simulate(N, S, C, 0);          // 基准偏移
      for (const h0 of [0, 1, 13, 29, N - 1]) {
        const got = simulate(N, S, C, h0);
        const want = (((h0 + k) % N) + N) % N;
        if (got !== want) {
          fails++;
          console.log(`✗ 等变性 N=${N} S=${S} C=${C} h0=${h0}: got ${got}, want ${want}`);
        }
      }
      // 2) 反解：给定 winner，求 h0
      for (const winner of [0, 5, Math.floor(N / 2), N - 1]) {
        const h0 = (((winner - k) % N) + N) % N;
        const got = simulate(N, S, C, h0);
        if (got !== winner) {
          fails++;
          console.log(`✗ 反解 N=${N} S=${S} C=${C} winner=${winner}: got ${got}`);
        }
      }
    }
  }
}

console.log(fails === 0 ? '✓ 全部通过：等变性 + 反解正确' : `✗ ${fails} 项失败`);

// 3) 报告：不同 C 下指针名与 h0 的偏移 k
console.log('\n偏移 k（N=60, S=22）：');
for (const C of [0, 1, 2, 3, 10, 100, 200]) {
  console.log(`  C=${String(C).padStart(3)}  k=${simulate(60, 22, C, 0)}`);
}

// 4) 可见槽位数量统计（隐藏区 60° 覆盖多少个槽）
const S = 22;
const alpha = 360 / S;
const hiddenCount = 60 / alpha;
console.log(`\nS=22 时：槽角 ${alpha.toFixed(3)}°，隐藏区覆盖 ${hiddenCount.toFixed(2)} 个槽，可见约 ${(S - hiddenCount).toFixed(1)} 个`);

// 5) 瓶颈：单步换名在轮盘几乎静止时是否还成立
//    槽角 16.364°，若某帧 phi 前进量 < alpha，则有些步没有槽跨过 180° → 不换名
console.log('\n单步换名的成立条件：phi 单步前进量 >= alpha 才保证每步一换');
console.log(`  alpha = ${alpha.toFixed(3)}°，故单步转角必须 >= ${alpha.toFixed(3)}°`);
console.log('  => 尾段（< 0.05 rev/s）时槽位不再换名，这是正确行为（转速已低于一次换名所需）');

// 6) 但要注意：若把「步」定义为渲染帧而非槽位跨越，帧率波动会导致换名抖动
//    因此实现必须用「槽位跨越事件」驱动换名，而不是「每帧一次」
console.log('\n实现约束：换名必须由「槽位跨越事件」驱动，不能用「每帧一次」');
