import { Module } from '@nestjs/common';
import { EventsModule } from '../events/events.module.js';
import { CasesModule } from '../cases/cases.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { PoliciesController } from '../policies/policies.controller.js';
import { DECISION_ROUTER } from '../qc/decision-router.js';
import { EngineClient } from '../qc/engine.client.js';
import { DecisionRouterService } from './decision-router.service.js';
import { DecisionsController } from './decisions.controller.js';
import { DecisionsService } from './decisions.service.js';
import { DraftWorker } from './draft.worker.js';

/**
 * Routing of flagged cases (auto send or technician review), the draft job and
 * the policy switch. QcModule imports this for the router, so this module
 * provides its own EngineClient rather than importing QcModule back.
 */
@Module({
  imports: [CasesModule, JobsModule, EventsModule],
  controllers: [PoliciesController, DecisionsController],
  providers: [
    EngineClient,
    DecisionRouterService,
    { provide: DECISION_ROUTER, useExisting: DecisionRouterService },
    DraftWorker,
    DecisionsService,
  ],
  exports: [DECISION_ROUTER],
})
export class DecisionsModule {}
