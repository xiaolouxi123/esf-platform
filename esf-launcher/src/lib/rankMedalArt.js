import villagerArt from '../assets/rank-badges/01-villager.png';
import boxerArt from '../assets/rank-badges/02-martial-apprentice.png';
import warriorArt from '../assets/rank-badges/03-warrior.png';
import turtleArt from '../assets/rank-badges/05-turtle-disciple.png';
import successorArt from '../assets/rank-badges/06-turtle-successor.png';
import superArt from '../assets/rank-badges/07-super-saiyan.png';
import divineArt from '../assets/rank-badges/08-divine-realm.png';
import kaioArt from '../assets/rank-badges/09-kaioshin.png';
import destroyerArt from '../assets/rank-badges/10-destroyer.png';

/* 九段天梯勋章：已通过的《ESF 天梯美术设计》透明徽章（512×512，真 alpha）。
   旧「天下拳王」第 4 枚已退役，不引用 04-world-champion。key 是 rankLadder 的内部键。 */
export const RANK_MEDAL_ART = {
  villager: villagerArt,
  apprentice: boxerArt,
  fighter: warriorArt,
  turtle: turtleArt,
  crane: successorArt,
  super: superArt,
  divine: divineArt,
  kaio: kaioArt,
  destroyer: destroyerArt,
};
