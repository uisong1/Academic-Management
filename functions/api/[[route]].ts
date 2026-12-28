import { handleApi } from '../_lib/app';
import type { Env } from '../_lib/env';

export const onRequest: PagesFunction<Env> = ({ request, env }) => handleApi(request, env);
