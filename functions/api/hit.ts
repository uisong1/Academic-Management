import { countHit, type HitEnv } from '../_lib/hit';

export const onRequestPost: PagesFunction<HitEnv> = ({ request, env }) => countHit(request, env, Date.now());
