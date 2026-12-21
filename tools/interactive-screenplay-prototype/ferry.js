const ferry = (() => {
  const action = (id, text) => ({ id, type: 'action', text })
  const cue = (id, text) => ({ id, type: 'characterCue', text })
  const dialogue = (id, text) => ({ id, type: 'dialogue', text })
  const jump = (id, target, kind = 'scene') => ({ id, type: 'jump', target: { kind, id: target } })
  const end = (id, label) => ({ id, type: 'end', label })
  const when = (id, requires, ...blocks) => ({ id, type: 'when', requires, blocks })
  const group = (id, ...options) => ({ id, type: 'choiceGroup', joinId: `${id}-join`, options })
  const option = (id, label, blocks, attrs = {}) => ({ id, label, blocks, ...attrs })
  const scene = (id, title, place, interior, blocks) => ({
    id, title, heading: { id: `${id}-heading`, type: 'sceneHeading', intExt: interior ? '内景' : '外景', place, timeOfDay: '夜' },
    blocks,
  })
  const warehouseLoop = (id) => jump(id, 'warehouse-options', 'block')

  return {
    entrySceneId: 'gate',
    flags: {
      witness: '有证人',
      key: '有仓库钥匙',
      manifest: '有运单',
      alarm: '警报已触发',
    },
    scenes: {
      gate: scene('gate', '保安亭', '码头入口', false, [
        action('gate-opening', '林萧把照片折进大衣。闸灯闪了两下，值夜的保安从窗里抬头。'),
        group('gate-options',
          option('greet', '跟保安打招呼', [
            action('gate-greet-action', '保安把烟按进烟灰缸。'),
            cue('gate-greet-cue', '保安'),
            dialogue('gate-greet-dialogue', '今晚风大。'),
          ]),
          option('pass', '径直走过', [action('gate-pass-action', '保安抬头看了她一眼，把窗推上。')]),
        ),
        action('gate-common', '林萧穿过闸门。渡轮在远处鸣笛。'),
        jump('gate-to-pier', 'pier'),
      ]),
      pier: scene('pier', '码头', '渡轮码头', false, [
        action('pier-opening', '渡轮鸣笛了。林萧摊开照片，照片上的货车正在离开码头。'),
        action('pier-distress', '身后的水面传来求救声。栈桥尽头，船员开始收跳板。'),
        group('pier-options',
          option('rescue', '救落水者', [jump('pier-to-clinic', 'clinic')]),
          option('chase', '追货车', [jump('pier-to-bridge', 'bridge')]),
          option('ferry', '登上渡轮', [jump('pier-to-ferry', 'ferry')]),
        ),
      ]),
      clinic: scene('clinic', '医务室', '码头医务室', true, [
        action('clinic-opening', '落水者裹着毛毯。他一眼认出照片上的货车，随后压低声音。'),
        cue('clinic-cue', '落水者'),
        dialogue('clinic-dialogue', '我看见他们装的是什么。'),
        group('clinic-options',
          option('testify', '说服他作证', [
            action('clinic-testify', '他点头，把号码写在她的手心。'),
            jump('clinic-testify-to-warehouse', 'warehouse'),
          ], { set: ['witness'] }),
          option('protect', '替他保密', [
            action('clinic-protect', '他把仓库钥匙塞进她掌心。'),
            cue('clinic-protect-cue', '落水者'),
            dialogue('clinic-protect-dialogue', '别说是我给的。'),
            jump('clinic-protect-to-warehouse', 'warehouse'),
          ], { set: ['key'] }),
        ),
      ]),
      bridge: scene('bridge', '天桥', '货运天桥', false, [
        action('bridge-opening', '货车在天桥下减速。驾驶台上压着一张纸，车灯正扫过仓库卷帘门。'),
        group('bridge-options',
          option('tail', '跟踪货车', [
            action('bridge-tail', '林萧贴着挡风板的阴影，等货车驶进仓库。'),
            jump('bridge-tail-to-warehouse', 'warehouse'),
          ]),
          option('smash', '砸窗拦车', [
            action('bridge-smash', '林萧扯下运单。货车的警报随即响起来。'),
            jump('bridge-smash-to-warehouse', 'warehouse'),
          ], { set: ['manifest', 'alarm'] }),
          option('report', '通知警方', [
            action('bridge-report', '警方封锁现场，将林萧带去做笔录。'),
            jump('bridge-to-police', 'police'),
          ]),
        ),
      ]),
      ferry: scene('ferry', '渡轮', '渡轮甲板', false, [
        action('ferry-opening', '跳板在林萧身后慢慢抬起。驶过航标时，她把照片揉成一团，攥在手里，直到船靠上对岸。'),
        end('ferry-end', '抵达对岸'),
      ]),
      warehouse: scene('warehouse', '仓库', '三号仓库', true, [
        action('warehouse-opening', '卷帘门留了一条缝。值班室里有一张办公桌、六格监控和上锁的证物柜。'),
        when('warehouse-alarm', ['alarm'], action('warehouse-alert', '警报响过，保安正在清空仓库。')),
        group('warehouse-options',
          option('search', '搜办公桌', [
            action('warehouse-search', '抽屉里有运单的副本。林萧把它折好收起。'),
            warehouseLoop('warehouse-search-loop'),
          ], { once: true, set: ['manifest'] }),
          option('review', '查看监控', [
            { id: 'warehouse-footage', type: 'sequence', variants: [
              action('warehouse-footage-first', '第一段录像拍到凌晨两点装货。'),
              action('warehouse-footage-second', '第二段录像拍到有人在销毁证据。'),
              action('warehouse-footage-last', '录像回放结束，雪花再次铺满屏幕。'),
            ] },
            warehouseLoop('warehouse-review-loop'),
          ]),
          option('cabinet', '打开证物柜', [
            action('warehouse-cabinet', '证物柜的盒子里压着一张盖章运单。'),
            warehouseLoop('warehouse-cabinet-loop'),
          ], { requires: 'key', once: true, set: ['manifest'] }),
          option('call', '叫证人指认货物', [
            action('warehouse-call', '林萧拨通电话。证人让她先问一个问题。'),
            group('warehouse-call-options',
              option('askCargo', '问他箱子里是什么', [
                cue('warehouse-cargo-cue', '证人'),
                dialogue('warehouse-cargo-dialogue', '那些箱子里装的是医疗器材。'),
              ]),
              option('askTime', '问他什么时候装货', [
                cue('warehouse-time-cue', '证人'),
                dialogue('warehouse-time-dialogue', '凌晨两点。我记得他们那时换了班。'),
              ]),
            ),
            action('warehouse-call-common', '值班室外传来脚步声。林萧挂断电话。'),
            warehouseLoop('warehouse-call-loop'),
          ], { requires: 'witness', once: true }),
          option('leave', '离开仓库', [jump('warehouse-to-side', 'side')]),
        ),
      ]),
      side: scene('side', '侧门', '仓库侧门', false, [
        action('side-opening', '正门通向码头公路。雨棚下面还有一扇上了锁的维修门。'),
        group('side-options',
          option('serviceExit', '走维修通道', [jump('side-service-to-police', 'police')], { requires: 'key' }),
          option('mainExit', '走正门', [jump('side-main-to-police', 'police')], { forbids: 'alarm' }),
          option('fallback', '无可用出口 · 自动继续', [
            action('side-blocked', '警报封锁了正门，维修通道也打不开。故事自动继续。'),
            jump('side-to-blocked', 'blocked'),
          ], { automatic: true }),
        ),
      ]),
      police: scene('police', '警局', '值班警局', true, [
        action('police-opening', '值班警员拉开椅子，把一张笔录表推到林萧面前。'),
        when('police-full-evidence', ['manifest', 'witness'],
          action('police-full', '证人与运单互相印证。警员拨通了海事局的电话。'),
          end('police-filed', '警方立案'),
        ),
        when('police-some-evidence', ['manifest'],
          action('police-some', '警员给运单编了档案号。「有证人就再来找我。」'),
          end('police-pending', '线索暂存'),
        ),
        action('police-no-evidence', '只有一张照片。林萧隔着警局的窗，看见船灯越来越远。'),
        end('police-no-case', '目送货船离港'),
      ]),
      blocked: scene('blocked', '被保安拦下', '维修门', false, [
        action('blocked-opening', '维修门锁着。林萧刚要折返，保安的手电已经打在她手上的运单上。'),
        end('blocked-end', '调查中断'),
      ]),
    },
  }
})()

if (typeof module !== 'undefined') module.exports = ferry
