import type { WorldDefinition } from '@devrealm/core';
import { lore } from './lore';
import { cast } from './lore/cast';
import { openingChapters } from './openings';
import { worldRules } from './rules';

export const xianxia: WorldDefinition = {
  id: 'qinglan',
  lore,
  cast,
  rules: worldRules,
  opening(profile) {
    const player = {profile, realm: '凡人'} as const;
    if (profile.origin === 'custom') {
      return {state: {player, scene: {location:'青岚', minute: 420, present: []}, facts: []}};
    }
    const {minute, body, ...narrative} = openingChapters[profile.origin];
    return {state: {
      player, scene: {location: narrative.scene.location, minute, present: narrative.scene.present}, facts: [],
    }, narrative: {...narrative, body: body(profile.name)}};
  },
};
