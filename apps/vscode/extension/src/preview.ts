import { METADATA_MARKER } from '@devrealm/narrative';
import { MockProvider, type Message } from '@devrealm/ai';
import type { Narrative } from '@devrealm/core';

type PreviewContext = {
  action: string | null;
  player: {profile: {name: string; background: string}};
  scene: {location: string; present: string[]};
  recent: {turn: number}[];
};

export const previewProvider = () => new MockProvider((messages: Message[]) => {
  const {action, scene, recent, player} = JSON.parse(messages.at(-1)!.content) as PreviewContext;
  const {name, background} = player.profile;
  const turn = (recent.at(-1)?.turn ?? 0) + 1;
  if (action === null) {
    return frame(`${name}在青云镇的雨棚底下歇脚，随身那点旧物裹了两层布。茶摊老板问起出身，${name}只答了半句：“${background}。”老板听完，把原本盛给自己的那碗姜水推了过去。

“过河先等等。”他往雨里一指，一艘没点灯的小船贴着石阶过来了，“船上的人昨夜也这么说，一样没等。”

纤绳拴住石桩的时候，撑船的女人从船舱里递出一盏灯。灯罩破了一面，火居然还亮着。她瞧见${name}手上那碗姜水，问能不能再讨一碗。船篷下一点动静都没有。`, {
      title:'雨夜过津',
      scene:{location:'青云镇 · 河埠', elapsedMinutes: 0,present:['茶摊老板','撑船的女人']},
      options:['讨一碗姜水，亲自送到船边','问茶摊老板昨夜的客人是谁','沿街去寻一处能落脚的店家'],
      facts:[],
    });
  }

  const person = scene.present[0] ?? '沿街的货郎';
  if (/绕开|不管|离开|后墙|走开|回家|不理|上路|客栈|落脚/.test(action)) {
    return frame(`${name}离开时，听见${person}在背后叫了一声。那人没有追，只把原本拿在手里的东西收进衣襟。路口的雪被来往的脚踩成了泥。${name}挑着尚且干净的一侧走，绕过垂到眼前的竹篱。

转到驿道口，替人修伞的老人还在收摊。他望了一眼天色，夹着那把没修完的油伞，冲${name}问道：“是出门，还是住店？今夜镇上的门关得早，要留得赶紧。”他说着低头翻自己的钱袋，数来数去，少了一个子。`, {
      title:'驿道口', scene:{location:'青云镇 · 驿道口',elapsedMinutes:30,present:['修伞老人']},
      options:['过去帮他把摊子收齐','问他哪条路还开着','继续沿着驿道走'], facts:[],
    });
  }
  if (/飞升|筑基|成仙|金丹|无敌/.test(action)) {
    return frame(`${name}试着屏住呼吸，许久，只等到指尖一阵发麻。脚下的湿土没挪动分毫。${person}看了片刻，把手里的灯偏向低处。“先踩稳，你脚边有道沟。”

沟里积了水，映着檐边一角碎瓦。${name}弯下腰，才看见有双细底布履的印子从沟边折过去。留脚印的人走得急，右脚落地深，步子却比常人短。再往外走便是车辙，那里什么也辨不出了。`, {
      scene:{location:scene.location,elapsedMinutes:1,present:scene.present},
      options:['沿布履的印子走几步','问他是谁从沟边经过'],facts:[],
    });
  }
  const paragraphs = [
    `灯里的火刚一跳，${person}就用掌心遮住了它。近处一块门板被风吹松，碰在砖沿上，两声轻，一声重。

“今早来过两个挑夫。”那人往暗处看了一眼，俯身拾起一段湿透的麻绳，“大的走得稳，小的脚上有伤。他们都问过回镇的路。我给他们指了桥，走到半截，又看着他们折回去。”

${name}低头端详，麻绳两端都拴过东西，其中一端留着一道极细的割口。檐外落下最后一捧雪水。远处有人推车经过，车轮陷在泥里，推车的人低骂了一声。`,
    `${person}从门边挪开了半步，拿鞋尖把地上一枚变形的铜钱翻过来。“推车的还缺一把手。你要问话，帮他把车推过去，他自然肯说。”

车上堆的是扎紧的稻草，最上头压着一只饭篮。推车人扶住木辕，不停地回头看。他大约认得檐下的${person}，抬过一次手，见${name}这边没人回他，索性扭过脸去，自己把肩膀抵进车辕下面。`,
    `风停了一会儿，檐上的雪水一滴滴落下来。${person}靠着墙把湿袖子拧干，说起镇里那家姓魏的药铺。“赊药有什么稀奇。她给那两个外地人看伤，自己的手倒冻出了疮。隔日再去，连门闩都换了。”

这话说得很随意，说完了，那人却在路口站住，望了许久。${name}顺着望过去，只瞧见车辙旁扔着一把磨秃的扫帚，下面压了一张被水泡软的纸。`,
  ];
  return frame(paragraphs[(turn - 1) % paragraphs.length], {
    scene: {location:scene.location,elapsedMinutes:2,present:scene.present},
    options:['看看此处留下的痕迹','当面问清对方接下来的打算','离开这里，去镇上找地方歇脚'],
    facts: turn === 1 ? [{
      id:'two-porters-rumor',statement:`${person}说今早有两名挑夫来问回镇的路，其中一人脚上有伤。`,
      about:[person,'挑夫'],kind:'reported',
    }] : [],
  });
}, 26);

function frame(body: string, proposal: Omit<Narrative,'body'|'model'>) {
  return body + METADATA_MARKER + JSON.stringify(proposal);
}
