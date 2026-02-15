import { Module } from '@nestjs/common';
import { GovernanceController } from './governance.controller';
import { GovernanceService } from './governance.service';
import { ServicesModule } from '../services/services.module';

@Module({
    imports: [ServicesModule],
    controllers: [GovernanceController],
    providers: [GovernanceService],
    exports: [GovernanceService],
})
export class GovernanceModule { }
