import {
    Controller,
    Post,
    Param,
    ParseUUIDPipe,
    HttpCode,
    HttpStatus,
} from '@nestjs/common';
import { CicdService } from './cicd.service';
import { ServicesService } from '../services/services.service';

@Controller('services')
export class CicdController {
    constructor(
        private readonly cicdService: CicdService,
        private readonly servicesService: ServicesService,
    ) { }

    @Post(':id/generate-pipeline')
    @HttpCode(HttpStatus.OK)
    async generatePipeline(@Param('id', ParseUUIDPipe) id: string) {
        const service = await this.servicesService.findOne(id);

        const result = this.cicdService.generatePipeline({
            serviceName: service.name,
            runtime: service.runtime,
            region: service.region,
            ecsClusterName: `platformops-cluster`,
            ecsServiceName: `platformops-${service.name}`,
            containerPort: 3000,
        });

        return {
            serviceId: id,
            serviceName: service.name,
            artifacts: {
                githubActionsYaml: result.githubActionsYaml,
                dockerfile: result.dockerfile,
            },
        };
    }
}
