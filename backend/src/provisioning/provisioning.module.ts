import { Module } from '@nestjs/common';
import { ProvisioningController } from './provisioning.controller';
import { ProvisioningService } from './provisioning.service';
import { ServicesModule } from '../services/services.module';

@Module({
    imports: [ServicesModule],
    controllers: [ProvisioningController],
    providers: [ProvisioningService],
    exports: [ProvisioningService],
})
export class ProvisioningModule { }
