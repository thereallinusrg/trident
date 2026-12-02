// SPDX-License-Identifier: AGPL-3.0-only
// Scaffold check (PLAN.md §4 task 4): the bundle resolves ~/common and gets upstream's build-time config.
import {STATIC_CONFIG} from '~/common/config';

console.log(STATIC_CONFIG);
