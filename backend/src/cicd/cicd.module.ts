import { Module } from '@nestjs/common';
import { CicdController } from './cicd.controller';
import { CicdService } from './cicd.service';
import { ServicesModule } from '../services/services.module';

@Module({
    imports: [ServicesModule],
    controllers: [CicdController],
    providers: [CicdService],
    exports: [CicdService],
})
export class CicdModule { }
