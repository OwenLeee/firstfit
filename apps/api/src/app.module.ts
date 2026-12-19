import { Module } from '@nestjs/common';
import { CasesApiModule } from './cases/cases-api.module.js';
import { DentistModule } from './dentist/dentist.module.js';
import { DoctorsModule } from './doctors/doctors.module.js';
import { EventsModule } from './events/events.module.js';
import { FollowUpModule } from './follow-up/follow-up.module.js';
import { IntakeModule } from './intake/intake.module.js';
import { RemakesModule } from './remakes/remakes.module.js';
import { RxModule } from './rx/rx.module.js';

@Module({
  imports: [
    CasesApiModule,
    RxModule,
    IntakeModule,
    DentistModule,
    EventsModule,
    FollowUpModule,
    RemakesModule,
    DoctorsModule,
  ],
})
export class AppModule {}
