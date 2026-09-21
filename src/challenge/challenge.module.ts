import { Module } from '@nestjs/common';
import { ChallengeController } from './challenge.controller';
import { ChallengeService } from './challenge.service';
import { Challenge } from './entity/challenge.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Participation } from '../participation/entity/participation.entity';

@Module({
  // Participation은 상세 조회의 my_status용. ParticipationModule이 ChallengeModule을 import하므로
  // 서비스가 아니라 리포지토리만 등록해 모듈 순환 의존을 피한다.
  imports: [TypeOrmModule.forFeature([Challenge, Participation]),],
  controllers: [ChallengeController],
  providers: [ChallengeService],
  exports: [ChallengeService]
})
export class ChallengeModule {}
