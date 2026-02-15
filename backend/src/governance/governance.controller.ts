import {
    Controller,
    Post,
    Get,
    Param,
    Body,
    ParseUUIDPipe,
    HttpCode,
    HttpStatus,
} from '@nestjs/common';
import { GovernanceService } from './governance.service';
import { ServicesService } from '../services/services.service';

@Controller('services')
export class GovernanceController {
    constructor(
        private readonly governanceService: GovernanceService,
        private readonly servicesService: ServicesService,
    ) { }

    @Get(':id/cost-estimate')
    async getCostEstimate(@Param('id', ParseUUIDPipe) id: string) {
        const service = await this.servicesService.findOne(id);

        return this.governanceService.estimateCost({
            instanceType: service.instanceType,
            enableDatabase: service.enableDatabase,
            enableCache: service.enableCache,
        });
    }

    @Post('validate-tags')
    @HttpCode(HttpStatus.OK)
    validateTags(@Body() body: { tags: Record<string, string> }) {
        return this.governanceService.validateTags(body.tags);
    }

    @Post('validate-name')
    @HttpCode(HttpStatus.OK)
    validateName(@Body() body: { name: string }) {
        return this.governanceService.validateNamingConvention(body.name);
    }
}
