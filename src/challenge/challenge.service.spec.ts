import { Test, TestingModule } from '@nestjs/testing';
import { ChallengeService } from './challenge.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Challenge } from './entity/challenge.entity';
import { Not, QueryFailedError } from 'typeorm';
import { ResponseChallengeDto } from './dto/response-challenge.dto';
import { ResponseChallengeDetailDto } from './dto/response-challenge-detail.dto';
import { Participation } from '../participation/entity/participation.entity';
import { ResponsePagingDto } from '../common/dto/response-paging.dto';

const makeDupEntryError = (sqlMessage: string): QueryFailedError => {
  const driverError = Object.assign(new Error(sqlMessage), { code: 'ER_DUP_ENTRY', sqlMessage });
  return new QueryFailedError('INSERT ...', [], driverError);
};

describe('ChallengeService', () => {
  let service: ChallengeService;
  let result: any;
  let challenges: any[];
  const today = new Date();

  const mockChallengeRepository = {
    findAndCount: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    softDelete: jest.fn(),
  }

  const mockParticipationRepository = {
    findOne: jest.fn(),
  }

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChallengeService,
        { provide: getRepositoryToken(Challenge), useValue: mockChallengeRepository,},
        { provide: getRepositoryToken(Participation), useValue: mockParticipationRepository,},
      ],
    }).compile();

    service = module.get<ChallengeService>(ChallengeService);
    jest.clearAllMocks();
    
    challenges = [
      {
        id: 1, 
        type: 0, 
        mininum_count: 1, 
        title: '테스트', 
        content: '테스트',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-12-31'),
        author: { id: 1, },
        deleted_at: null,
        create_at: new Date(),
        update_at: new Date(),
      },
      {
        id: 2, 
        type: 1, 
        mininum_count: 1, 
        title: '테스트2', 
        content: '테스트2',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-12-20'),
        author: { id: 2, },
        deleted_at: null,
        create_at: new Date(),
        update_at: new Date(),
      }
    ];
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe("findAll", () => {
    it("ResponseDTO 확인", async() => {
      jest.spyOn(mockChallengeRepository, 'findAndCount').mockResolvedValue([[challenges[0]], 1]);
      
      result = await service.findAll(1, 10);
      expect(result).toBeInstanceOf(ResponsePagingDto);
      expect(result.items).toBeInstanceOf(Array);
      expect(result.items[0]).toBeInstanceOf(ResponseChallengeDto);
      expect(result.meta).toBeInstanceOf(Object);
    });

    it('종료되지 않은 챌린지만 조회한다', async () => {
      const spy = jest.spyOn(mockChallengeRepository, 'findAndCount').mockResolvedValue([[], 0]);

      await service.findAll(1, 10);

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            end_date: expect.any(Object), // MoreThanOrEqual
          },
          skip: 0,
          take: 10,
        }),
      );
    });

    it('최신순으로 정렬된다', async () => {
      const spy = jest.spyOn(mockChallengeRepository, 'findAndCount').mockResolvedValue([[], 0]);

      await service.findAll(1, 10);
      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { created_at: 'DESC' },
        }),
      );
    });
  });

  describe('findOne', () => {
    it('값이 있는 경우', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(challenges[0]);

      result = await service.findOne(1);
      expect(mockChallengeRepository.findOne).toHaveBeenCalledWith({
        where: { id: 1 },
        relations: ["author"]
      });
      expect(result).toBeTruthy();
    });

    it('값이 없는 경우', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(null);

      result = await service.findOne(3);
      //expect(mockChallengeRepository.findOne).toHaveBeenCalled();
      expect(result).toBeNull();
    });
  });

  describe('findOneById', () => {
    it('참가한 경우 my_status에 참가 상태를 담는다', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(challenges[0]);
      mockParticipationRepository.findOne.mockResolvedValue({ id: 5, status: 2 });

      result = await service.findOneById(1, 7);

      expect(mockParticipationRepository.findOne).toHaveBeenCalledWith({
        select: { id: true, status: true },
        where: { challenge: { id: 1 }, user: { id: 7 } },
      });
      expect(result).toBeInstanceOf(ResponseChallengeDetailDto);
      expect(result.id).toBe(1);
      expect(result.my_status).toBe(2);
    });

    it('참가하지 않은 경우 my_status는 null이다', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(challenges[0]);
      mockParticipationRepository.findOne.mockResolvedValue(null);

      result = await service.findOneById(1, 7);

      expect(result.my_status).toBeNull();
    });

    it('챌린지가 없으면 참가 조회 없이 null을 반환한다', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(null);

      result = await service.findOneById(3, 7);

      expect(result).toBeNull();
      expect(mockParticipationRepository.findOne).not.toHaveBeenCalled();
    });
  });

  describe('findTitle', () => {
    it('제목이 중복인 경우', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(challenges[1]);

      result = await service.findByTitle('테스트2', 1);
      expect(mockChallengeRepository.findOne).toHaveBeenCalledWith({ 
        where: {id: Not(1), title: '테스트2'},
        withDeleted: true,
      });
      expect(result.title).toEqual('테스트2');
    });

    it('제목이 중복이 아닌 경우', async () => {
      mockChallengeRepository.findOne.mockResolvedValue(null);
      result = await service.findByTitle('테스트3', 3);
      expect(result).toBeNull();
    });
  });

  describe("create", () => {
    let dto = {
        type: 1, 
        mininum_count: 1,
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-12-18'),
    };
    const challengeEntity = {
      id: 3, 
      author: { id: 3 },
      deleted_at: null, 
      ...dto,
      start_date: dto.start_date,
      end_date: dto.end_date,
      create_at: today,
      update_at: today,
    };
    it("챌린지 생성 성공", async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);

      mockChallengeRepository.create.mockReturnValue(challengeEntity);
      mockChallengeRepository.save.mockResolvedValue(challengeEntity);

      result = await service.create(3, dto);
      expect(service.findByTitle).toHaveBeenCalled();
      expect(mockChallengeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: dto.title,
          author: { id: 3 },
        }),
      );

      expect(result.id).toBe(3);
      expect(result.title).toEqual(dto.title);
      expect(result).toHaveProperty('author_id');
    });

    it('제목이 중복인 경우', async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(challenges[1]);
      dto = {
        type: 1, 
        mininum_count: 1,
        title: '테스트2',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-12-18'),
      };
      
      await expect(service.create(3, dto)).rejects.toThrow("중복된 제목입니다.");
    });

    it('끝일이 작은 경우', async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);
      dto = {
        type: 1, 
        mininum_count: 1,
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-11-30')
      };

      await expect(service.create(3, dto)).rejects.toThrow("날짜 설정이 잘못되었습니다.");
    });

    it('날짜 포맷이 잘못된 경우', async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);

      dto = {
        type: 1, 
        mininum_count: 1,
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-122323'),
        end_date: new Date('2025-12-05')
      };

      await expect(service.create(3, dto)).rejects.toThrow("날짜 설정이 잘못되었습니다.");
    });

    it("findByTitle 통과 후 save에서 유니크 제약 위반이 발생한 경우 (동시 요청 레이스)", async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);
      dto = {
        type: 1,
        mininum_count: 1,
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-12-18'),
      };
      mockChallengeRepository.create.mockReturnValue(challengeEntity);

      const dupError = makeDupEntryError("Duplicate entry '테스트3' for key 'idx_unique_challenge_title'");
      mockChallengeRepository.save.mockRejectedValue(dupError);

      await expect(service.create(3, dto)).rejects.toThrow("중복된 제목입니다.");
    });

    it('save에서 다른 유니크 제약 위반이 발생하면 그대로 전파한다', async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);
      mockChallengeRepository.create.mockReturnValue(challengeEntity);

      const dupError = makeDupEntryError("Duplicate entry 'x' for key 'some_other_index'");
      mockChallengeRepository.save.mockRejectedValue(dupError);

      await expect(service.create(3, dto)).rejects.toThrow(dupError);
    });

    it('save에서 유니크 제약과 무관한 에러가 발생하면 그대로 전파한다', async () => {
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);
      mockChallengeRepository.create.mockReturnValue(challengeEntity);

      const otherError = new Error('connection lost');
      mockChallengeRepository.save.mockRejectedValue(otherError);

      await expect(service.create(3, dto)).rejects.toThrow(otherError);
    });
  });

  describe("update", () => {
    let dto = {
      title: '테스트3',
      content: '테스트3',
      start_date: new Date('2025-12-01'),
      end_date: new Date('2026-01-01'),
    };

    it("챌린지 수정 성공", async () => {
      const challenge = {
        ...challenges[0],
        author_id: challenges[0].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);

      const savedEntity = { ...challenges[0], ...dto, };
      mockChallengeRepository.save.mockResolvedValue(savedEntity);

      result = await service.update(1, 1, dto);
      expect(mockChallengeRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: challenges[0].id,
          title: dto.title,
          content: dto.content,
          start_date: dto.start_date,
          end_date: dto.end_date,
        }),
      );
      expect(result.title).toEqual(dto.title);
      expect(result.content).toEqual(dto.content);
      expect(result).not.toHaveProperty('created_at');
    });

    it('챌린지가 없는 경우', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue(null);
      await expect(service.update(3, 1, dto)).rejects.toThrow("챌린지가 없습니다.");
    
    });

    it("제목이 중복인 경우", async () => {
      const challenge = {
        ...challenges[1],
        author_id: challenges[1].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      jest.spyOn(service, 'findByTitle').mockResolvedValue(challenges[0]);

      dto = {
        title: '테스트',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2025-12-05')
      };

      await expect(service.update(2, 2, dto)).rejects.toThrow("중복된 제목입니다.");
    });

    it("작성자가 아닌 경우", async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue(challenges[0]);
      await expect(service.update(1, 2, dto)).rejects.toThrow("작성자만 접근 가능합니다.");
    });

    it("작성자가 탈퇴하여 author가 null인 경우", async () => {
      const challenge = { ...challenges[0], author: null };
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      await expect(service.update(1, 1, dto)).rejects.toThrow("작성자만 접근 가능합니다.");
    });

    it("날짜가 잘못된 경우", async () => {
      const challenge = {
        ...challenges[0],
        author_id: challenges[0].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);
      
      dto = { ...dto, title: '테스트3', end_date: new Date('2025-11-30') };
      await expect(service.update(1, 1, dto)).rejects.toThrow("날짜 설정이 잘못되었습니다.");
    });

    it("findByTitle 통과 후 save에서 유니크 제약 위반이 발생한 경우 (동시 요청 레이스)", async () => {
      const challenge = {
        ...challenges[0],
        author_id: challenges[0].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);

      dto = {
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2026-01-01'),
      };
      const dupError = makeDupEntryError("Duplicate entry '테스트3' for key 'idx_unique_challenge_title'");
      mockChallengeRepository.save.mockRejectedValue(dupError);

      await expect(service.update(1, 1, dto)).rejects.toThrow("중복된 제목입니다.");
    });

    it('save에서 다른 유니크 제약 위반이 발생하면 그대로 전파한다', async () => {
      const challenge = {
        ...challenges[0],
        author_id: challenges[0].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);

      dto = {
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2026-01-01'),
      };
      const dupError = makeDupEntryError("Duplicate entry 'x' for key 'some_other_index'");
      mockChallengeRepository.save.mockRejectedValue(dupError);

      await expect(service.update(1, 1, dto)).rejects.toThrow(dupError);
    });

    it('save에서 유니크 제약과 무관한 에러가 발생하면 그대로 전파한다', async () => {
      const challenge = {
        ...challenges[0],
        author_id: challenges[0].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);
      jest.spyOn(service, 'findByTitle').mockResolvedValue(null);

      dto = {
        title: '테스트3',
        content: '테스트3',
        start_date: new Date('2025-12-01'),
        end_date: new Date('2026-01-01'),
      };
      const otherError = new Error('connection lost');
      mockChallengeRepository.save.mockRejectedValue(otherError);

      await expect(service.update(1, 1, dto)).rejects.toThrow(otherError);
    });
  });

  describe("delete", () => {
    it("챌린지 삭제 성공", async () => {
      const challenge = {
        ...challenges[0],
        author_id: challenges[0].author.id,
      }
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);

      result = await service.delete(1, 1);
      expect(service.findOne).toHaveBeenCalledWith(1);
      expect(mockChallengeRepository.softDelete).toHaveBeenCalledWith({ id: 1});
    });

    it('챌린지가 없는 경우', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue(null);

      await expect(service.delete(3, 1)).rejects.toThrow("챌린지가 없습니다.");
    })

    it('작성자가 아닌 경우', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue(challenges[0]);

      await expect(service.delete(1, 3)).rejects.toThrow("작성자만 접근 가능합니다.");
    });

    it('작성자가 탈퇴하여 author가 null인 경우', async () => {
      const challenge = { ...challenges[0], author: null };
      jest.spyOn(service, 'findOne').mockResolvedValue(challenge);

      await expect(service.delete(1, 1)).rejects.toThrow("작성자만 접근 가능합니다.");
    });
  });
});
