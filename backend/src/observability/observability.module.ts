import { Module } from '@nestjs/common';
import { ObservabilityController } from './observability.controller';
import { ObservabilityService } from './observability.service';
import { ServicesModule } from '../services/services.module';

@Module({
    imports: [ServicesModule],
    controllers: [ObservabilityController],
    providers: [ObservabilityService],
    exports: [ObservabilityService],
})
export class ObservabilityModule { }
