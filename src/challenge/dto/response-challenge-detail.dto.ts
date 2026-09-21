import { Challenge } from "../entity/challenge.entity";
import { ResponseChallengeDto } from "./response-challenge.dto";

// 상세 조회 전용 응답 — 목록/생성/수정 응답(ResponseChallengeDto)에는 "내 참가 상태"가 의미 없어 분리한다.
export class ResponseChallengeDetailDto extends ResponseChallengeDto {
  // 요청자의 참가 상태: null이면 미참가, 0: 진행 중, 1: 완료, 2: 포기
  readonly my_status: number | null;

  private constructor(entity: Challenge, myStatus: number | null) {
    super(entity);
    this.my_status = myStatus;
  }

  static fromWithStatus(challenge: Challenge, myStatus: number | null): ResponseChallengeDetailDto {
    return new ResponseChallengeDetailDto(challenge, myStatus);
  }
}
