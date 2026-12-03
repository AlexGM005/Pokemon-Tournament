interface PokemonAPIResponse {
  id: number;
  name: string;
  stats: Array<{
    base_stat: number;
    stat: { name: string };
  }>;
  types: Array<{
    type: { name: string };
  }>;
}

interface Pokemon {
  id: number;
  name: string;
  hp: number;
  attack: number;
  defense: number;
  speed: number;
  types: string[];
}

type PokemonStat = keyof Pick<Pokemon, 'hp' | 'attack' | 'defense' | 'speed'>;

interface CacheStats {
  hits: number;
  misses: number;
  size: number;
  hitRate: string;
}

interface BattleResult {
  winner: Pokemon;
  loser: Pokemon;
  rounds: number;
  summary: string;
}

class PokemonNotFoundError extends Error {}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function transformPokemon(data: PokemonAPIResponse): Pokemon {
  const getStat = (statName: string): number =>
    data.stats.find((s) => s.stat.name === statName)?.base_stat ?? 0;

  const types = data.types.map((t) => t.type.name);

  return {
    id: data.id,
    name: data.name,
    hp: getStat('hp'),
    attack: getStat('attack'),
    defense: getStat('defense'),
    speed: getStat('speed'),
    types,
  };
}

async function fetchPokemon(
  identifier: string | number,
  maxAttempts: number = 3
): Promise<Pokemon> {
  const normalized = encodeURIComponent(String(identifier).trim().toLowerCase());
  const url = `https://pokeapi.co/api/v2/pokemon/${normalized}`;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(url);

      if (response.status === 404) {
        throw new PokemonNotFoundError(`Pokémon no encontrado: ${identifier}`);
      }

      if (!response.ok) {
        throw new Error(`Error HTTP ${response.status} al obtener ${identifier}`);
      }

      const data = (await response.json()) as PokemonAPIResponse;
      return transformPokemon(data);
    } catch (error) {
      if (error instanceof PokemonNotFoundError) {
        throw error;
      }

      if (attempt === maxAttempts) {
        throw error;
      }

      const delay = 300 * 2 ** (attempt - 1);
      await sleep(delay);
    }
  }

  throw new Error(`No se pudo obtener el Pokémon: ${identifier}`);
}

async function fetchMultiplePokemon(
  identifiers: (string | number)[]
): Promise<Pokemon[]> {
  const promises = identifiers.map((id) => fetchPokemon(id));
  return Promise.all(promises);
}

async function fetchMultiplePokemonResilient(
  identifiers: (string | number)[]
): Promise<Pokemon[]> {
  const promises = identifiers.map((id) => fetchPokemon(id));
  const results = await Promise.allSettled(promises);

  const validPokemon: Pokemon[] = [];

  for (const result of results) {
    if (result.status === 'fulfilled') {
      validPokemon.push(result.value);
    } else {
      console.warn('No se pudo obtener un Pokémon:', result.reason);
    }
  }

  return validPokemon;
}

class Comparator<T> {
  private compareFunction: (a: T, b: T) => number;

  constructor(compareFunction: (a: T, b: T) => number) {
    this.compareFunction = compareFunction;
  }

  max(a: T, b: T): T {
    return this.compareFunction(a, b) >= 0 ? a : b;
  }

  min(a: T, b: T): T {
    return this.compareFunction(a, b) <= 0 ? a : b;
  }

  sort(items: T[]): T[] {
    return [...items].sort(this.compareFunction);
  }
}

function getProperty<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key];
}

function comparePokemonByStat(
  stat: PokemonStat
): (a: Pokemon, b: Pokemon) => number {
  return (a: Pokemon, b: Pokemon) => getProperty(a, stat) - getProperty(b, stat);
}

class Cache<K, V> {
  private store: Map<K, V> = new Map<K, V>();
  private hits: number = 0;
  private misses: number = 0;

  get(key: K): V | undefined {
    if (this.store.has(key)) {
      this.hits++;
      return this.store.get(key);
    }
    this.misses++;
    return undefined;
  }

  set(key: K, value: V): void {
    this.store.set(key, value);
  }

  has(key: K): boolean {
    return this.store.has(key);
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }

  size(): number {
    return this.store.size;
  }

  getStats(): CacheStats {
    const total = this.hits + this.misses;
    const hitRate =
      total === 0 ? '0.0%' : `${((this.hits / total) * 100).toFixed(1)}%`;

    return {
      hits: this.hits,
      misses: this.misses,
      size: this.store.size,
      hitRate,
    };
  }
}

class PokemonService {
  private cache: Cache<string, Promise<Pokemon>> = new Cache();

  private normalizeKey(identifier: string | number): string {
    return String(identifier).trim().toLowerCase();
  }

  async getPokemon(identifier: string | number): Promise<Pokemon> {
    const key = this.normalizeKey(identifier);
    const cached = this.cache.get(key);
    if (cached) {
      return cached;
    }

    const promise = fetchPokemon(identifier);
    this.cache.set(key, promise);

    try {
      const pokemon = await promise;
      this.cache.set(String(pokemon.id), promise);
      this.cache.set(pokemon.name.toLowerCase(), promise);
      return pokemon;
    } catch (error) {
      this.cache.delete(key);
      throw error;
    }
  }

  async getBatch(identifiers: (string | number)[]): Promise<Pokemon[]> {
    return Promise.all(identifiers.map((id) => this.getPokemon(id)));
  }

  async getBatchResilient(identifiers: (string | number)[]): Promise<Pokemon[]> {
    const results = await Promise.allSettled(
      identifiers.map((id) => this.getPokemon(id))
    );
    const validPokemon: Pokemon[] = [];

    for (const result of results) {
      if (result.status === 'fulfilled') {
        validPokemon.push(result.value);
      } else {
        console.warn('No se pudo cargar un Pokémon:', result.reason);
      }
    }

    return validPokemon;
  }

  clearCache(): void {
    this.cache.clear();
  }

  getCacheSize(): number {
    return this.cache.size();
  }

  getCacheStats(): CacheStats {
    return this.cache.getStats();
  }
}

class BattleSimulator {
  private speedComparator: Comparator<Pokemon>;

  constructor() {
    this.speedComparator = new Comparator<Pokemon>(
      comparePokemonByStat('speed')
    );
  }

  private calculateDamage(attacker: Pokemon, defender: Pokemon): number {
    const atk = attacker.attack;
    const def = defender.defense;
    return Math.max(1, ((atk * atk) / (atk + def)) * 0.5);
  }

  battle(p1: Pokemon, p2: Pokemon): BattleResult {
    const first = this.speedComparator.max(p1, p2);
    const second = first === p1 ? p2 : p1;

    // Cada combatiente conserva juntos su Pokémon y su HP durante la batalla.
    // No se modifican las estadísticas base guardadas en la caché.
    let attacker = { pokemon: first, hp: first.hp };
    let defender = { pokemon: second, hp: second.hp };
    const maxRounds = 50;
    let rounds = 0;

    while (rounds < maxRounds && attacker.hp > 0 && defender.hp > 0) {
      const damage = this.calculateDamage(attacker.pokemon, defender.pokemon);
      defender.hp -= damage;
      rounds++;

      if (defender.hp <= 0) {
        break;
      }

      // Se intercambian los objetos completos: el HP sigue a su Pokémon.
      [attacker, defender] = [defender, attacker];
    }

    // Con el límite de 50 turnos, un empate exacto favorece a quien inició.
    const winner = attacker.hp >= defender.hp ? attacker : defender;
    const loser = winner === attacker ? defender : attacker;
    const turnsText = rounds === 1 ? 'turno' : 'turnos';
    const decision = loser.hp > 0 ? ' por HP restante' : '';

    return {
      winner: winner.pokemon,
      loser: loser.pokemon,
      rounds,
      summary: `${winner.pokemon.name} venció a ${loser.pokemon.name}${decision} en ${rounds} ${turnsText}`,
    };
  }
}

class Tournament {
  private service: PokemonService;
  private simulator: BattleSimulator;
  private attackComparator: Comparator<Pokemon>;

  constructor(
    service: PokemonService = new PokemonService(),
    simulator: BattleSimulator = new BattleSimulator()
  ) {
    this.service = service;
    this.simulator = simulator;
    this.attackComparator = new Comparator(comparePokemonByStat('attack'));
  }

  async runTournament(pokemonIds: (string | number)[]): Promise<Pokemon> {
    const competitors = await this.service.getBatchResilient(pokemonIds);

    if (competitors.length === 0) {
      throw new Error('No se pudo cargar ningún Pokémon válido para el torneo.');
    }

    console.log('\n=== Ranking previo por Ataque ===');
    const ranked = this.attackComparator.sort(competitors).reverse();
    ranked.forEach((p, index) => {
      console.log(
        `${index + 1}. ${p.name} (ATK: ${p.attack}, HP: ${p.hp}, SPD: ${p.speed})`
      );
    });

    let currentRound = competitors;
    let roundNumber = 1;

    while (currentRound.length > 1) {
      console.log(`\n=== Ronda ${roundNumber} ===`);
      const nextRound: Pokemon[] = [];

      for (let i = 0; i < currentRound.length; i += 2) {
        if (i + 1 >= currentRound.length) {
          console.log(`${currentRound[i].name} pasa directo a la siguiente ronda`);
          nextRound.push(currentRound[i]);
        } else {
          const result = this.simulator.battle(
            currentRound[i],
            currentRound[i + 1]
          );
          console.log(result.summary);
          nextRound.push(result.winner);
        }
      }

      currentRound = nextRound;
      roundNumber++;
    }

    const champion = currentRound[0];
    console.log(`\nCampeón del torneo: ${champion.name.toUpperCase()}!`);
    return champion;
  }
}

async function main(): Promise<void> {
  try {
    console.log('=== EXPERIMENTO 1: SECUENCIAL VS. CONCURRENTE ===');
    const sampleIds = [1, 4, 7, 25];

    console.time('Carga secuencial');
    for (const id of sampleIds) {
      await fetchPokemon(id);
    }
    console.timeEnd('Carga secuencial');

    console.time('Carga concurrente');
    await fetchMultiplePokemon(sampleIds);
    console.timeEnd('Carga concurrente');

    console.log('\n=== EXPERIMENTO 2: DEDUPLICACIÓN Y CACHÉ ===');
    const service = new PokemonService();

    // Las cinco solicitudes comparten tres peticiones: 1, 25 y 4.
    console.time('Lote con claves repetidas');
    await service.getBatch([1, 25, 1, 4, 25]);
    console.timeEnd('Lote con claves repetidas');

    // El ID 25 ya se resolvió, así que su nombre también está en caché.
    await service.getPokemon('Pikachu');
    console.log('Estadísticas tras Experimento 2:', service.getCacheStats());

    console.log('\n=== EXPERIMENTO 3: TORNEO 1 (CACHÉ PARCIAL) ===');
    const simulator = new BattleSimulator();
    const tournament = new Tournament(service, simulator);
    const pokemonIdsWithInvalid: (string | number)[] = [
      1, 4, 7, 25, 'no-existe-99999', 6, 9, 94, 130,
    ];

    console.time('Torneo 1 (caché fría/parcial)');
    const champion1 = await tournament.runTournament(pokemonIdsWithInvalid);
    console.timeEnd('Torneo 1 (caché fría/parcial)');
    console.log('\nEstadísticas del campeón:', champion1);
    console.log('Estadísticas de caché tras Torneo 1:', service.getCacheStats());

    console.log('\n=== EXPERIMENTO 4: TORNEO 2 (CACHÉ CALIENTE) ===');
    const validIds: (string | number)[] = [1, 4, 7, 25, 6, 9, 94, 130];

    console.time('Torneo 2 (caché caliente)');
    await tournament.runTournament(validIds);
    console.timeEnd('Torneo 2 (caché caliente)');
    console.log('Estadísticas finales de caché:', service.getCacheStats());
  } catch (error) {
    console.error('Error en la ejecución:', error);
  }
}

main();
export {};
