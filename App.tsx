
import React, { useState, useEffect, useRef, Suspense, useMemo } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PointerLockControls, Sky, Stars, PerspectiveCamera, Box, Plane } from '@react-three/drei';
import * as THREE from 'three';
import { GameState, ZombieData, SurvivalNews } from './types';
import { getSurvivalTips, analyzeTacticalImage, speakWarning } from './services/geminiService';

// --- Constants ---
const PLAYER_SPEED = 0.15;
const BASE_ZOMBIE_SPEED = 0.052; 
const DAMAGE_PER_HIT = 20; 
const ATTACK_RANGE = 1.6;
const REGEN_DELAY = 3000; 
const REGEN_RATE = 5; 
const PLAYER_RADIUS = 0.7;
const ZOMBIE_RADIUS = 0.4;
const GROUND_Y = 1.7; // Base height of the player's eyes/camera
const JUMP_FORCE = 0.26; 
const GRAVITY = 0.008; 
const ZOMBIE_JUMP_FORCE = 0.24; 
const ZOMBIE_GRAVITY = 0.008;

// --- Obstacle Definitions for Collision ---
const OBSTACLES = [
  { xMin: -40, xMax: 40, zMin: 38.5, zMax: 41.5 },   // North Wall
  { xMin: -40, xMax: 40, zMin: -41.5, zMax: -38.5 }, // South Wall
  { xMin: 38.5, xMax: 41.5, zMin: -40, zMax: 40 },   // East Wall
  { xMin: -41.5, xMax: -38.5, zMin: -40, zMax: 40 }, // West Wall
  { xMin: 13, xMax: 17, zMin: 13, zMax: 17 },       // Crate 1
  { xMin: -23, xMax: -17, zMin: -13, zMax: -7 },     // Crate 2
  { xMin: -6, xMax: 6, zMin: -26, zMax: -24 },      // Barrier
  { xMin: 24, xMax: 26, zMin: -26, zMax: -24 },     // Pillar 1
  { xMin: -26, xMax: -24, zMin: 24, zMax: 26 },     // Pillar 2
];

/**
 * Generic collision helper
 */
const checkObstacleCollision = (x: number, z: number, radius: number) => {
  for (const obs of OBSTACLES) {
    if (
      x + radius > obs.xMin &&
      x - radius < obs.xMax &&
      z + radius > obs.zMin &&
      z - radius < obs.zMax
    ) {
      return true;
    }
  }
  return false;
};

// --- Movement Hook ---
function usePlayerControls() {
  const keys = useRef<{ [key: string]: boolean }>({});

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      keys.current[e.code] = true;
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keys.current[e.code] = false;
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  return keys;
}

// --- Realistic Zombie Component ---
const RealisticZombie = ({ data, playerPos, onAttack, wave }: { data: ZombieData; playerPos: THREE.Vector3; onAttack: () => void; wave: number }) => {
  const meshRef = useRef<THREE.Group>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);
  const leftLegRef = useRef<THREE.Mesh>(null);
  const rightLegRef = useRef<THREE.Mesh>(null);
  const lastAttackTime = useRef(0);
  const [isFlashing, setIsFlashing] = useState(false);
  const prevHealth = useRef(data.health);
  
  // Zombie Physics State
  const verticalVelocity = useRef(0);
  const isOnGround = useRef(true);
  
  // Slightly increased speed scaling per wave
  const speed = useMemo(() => BASE_ZOMBIE_SPEED + (wave * 0.008), [wave]);
  
  const variations = useMemo(() => ({
    height: 1.6 + Math.random() * 0.3,
    skinColor: ['#5d6d4e', '#4e5d4e', '#6d6d5a', '#3d4a3d'][Math.floor(Math.random() * 4)],
    shirtColor: ['#34495e', '#95a5a6', '#2c3e50', '#7f8c8d'][Math.floor(Math.random() * 4)],
    shambleOffset: Math.random() * Math.PI * 2,
    shambleSpeed: 2 + Math.random() * 1.5
  }), []);

  // Visual feedback for being hit
  useEffect(() => {
    if (data.health < prevHealth.current) {
      setIsFlashing(true);
      const timer = setTimeout(() => setIsFlashing(false), 100);
      prevHealth.current = data.health;
      return () => clearTimeout(timer);
    }
  }, [data.health]);

  useFrame((state) => {
    if (!meshRef.current) return;
    
    const dx = playerPos.x - meshRef.current.position.x;
    const dz = playerPos.z - meshRef.current.position.z;
    const distanceXZ = Math.sqrt(dx * dx + dz * dz);
    
    const direction = new THREE.Vector3(dx, 0, dz).normalize();
    const t = state.clock.elapsedTime + variations.shambleOffset;
    
    if (distanceXZ > ATTACK_RANGE) {
      // Horizontal Movement with Collision
      const nextX = meshRef.current.position.x + direction.x * speed;
      if (!checkObstacleCollision(nextX, meshRef.current.position.z, ZOMBIE_RADIUS)) {
        meshRef.current.position.x = nextX;
      }
      
      const nextZ = meshRef.current.position.z + direction.z * speed;
      if (!checkObstacleCollision(meshRef.current.position.x, nextZ, ZOMBIE_RADIUS)) {
        meshRef.current.position.z = nextZ;
      }
      
      const targetRotation = Math.atan2(dx, dz);
      meshRef.current.rotation.y = THREE.MathUtils.lerp(meshRef.current.rotation.y, targetRotation, 0.1);
      
      // Random Jump Check
      if (isOnGround.current && Math.random() < 0.005) {
        verticalVelocity.current = ZOMBIE_JUMP_FORCE;
        isOnGround.current = false;
      }

      // Vertical Movement (Gravity/Jump)
      if (!isOnGround.current) {
        verticalVelocity.current -= ZOMBIE_GRAVITY;
        meshRef.current.position.y += verticalVelocity.current;

        if (meshRef.current.position.y <= 0) {
          meshRef.current.position.y = 0;
          verticalVelocity.current = 0;
          isOnGround.current = true;
        }
      } else {
        // Ground Shamble Animation
        const swing = Math.sin(t * variations.shambleSpeed);
        meshRef.current.position.y = Math.abs(swing) * 0.05;
        meshRef.current.rotation.z = swing * 0.03;

        if (leftLegRef.current) leftLegRef.current.rotation.x = swing * 0.4;
        if (rightLegRef.current) rightLegRef.current.rotation.x = -swing * 0.4;
      }
      
      // Arm Animation (Reaching)
      if (leftArmRef.current) leftArmRef.current.rotation.x = -Math.PI / 2.5 + Math.sin(t * 3) * 0.1;
      if (rightArmRef.current) rightArmRef.current.rotation.x = -Math.PI / 2.3 + Math.cos(t * 3) * 0.1;
    } else {
      const now = Date.now();
      if (now - lastAttackTime.current > 1200) {
        onAttack();
        lastAttackTime.current = now;
      }
    }
  });

  return (
    <group ref={meshRef} position={data.position}>
      <mesh position={[0, variations.height * 0.6, 0]}>
        <boxGeometry args={[0.5, variations.height * 0.45, 0.3]} />
        <meshStandardMaterial color={isFlashing ? "#ff0000" : variations.shirtColor} />
      </mesh>
      <mesh ref={leftLegRef} position={[-0.15, variations.height * 0.2, 0]}>
        <boxGeometry args={[0.18, variations.height * 0.4, 0.18]} />
        <meshStandardMaterial color={isFlashing ? "#ff0000" : "#2c3e50"} />
      </mesh>
      <mesh ref={rightLegRef} position={[0.15, variations.height * 0.2, 0]}>
        <boxGeometry args={[0.18, variations.height * 0.4, 0.18]} />
        <meshStandardMaterial color={isFlashing ? "#ff0000" : "#2c3e50"} />
      </mesh>
      <mesh ref={leftArmRef} position={[-0.35, variations.height * 0.75, 0]}>
        <boxGeometry args={[0.15, 0.7, 0.15]} />
        <meshStandardMaterial color={isFlashing ? "#ff0000" : variations.skinColor} />
      </mesh>
      <mesh ref={rightArmRef} position={[0.35, variations.height * 0.75, 0]}>
        <boxGeometry args={[0.15, 0.7, 0.15]} />
        <meshStandardMaterial color={isFlashing ? "#ff0000" : variations.skinColor} />
      </mesh>
      <mesh position={[0, variations.height * 0.9, 0]}>
        <boxGeometry args={[0.35, 0.35, 0.35]} />
        <meshStandardMaterial color={isFlashing ? "#ff0000" : variations.skinColor} />
      </mesh>
      <mesh position={[0.08, variations.height * 0.92, 0.18]}>
        <sphereGeometry args={[0.03]} />
        <meshBasicMaterial color="#ff0000" />
      </mesh>
      <mesh position={[-0.08, variations.height * 0.92, 0.18]}>
        <sphereGeometry args={[0.03]} />
        <meshBasicMaterial color="#ff0000" />
      </mesh>
    </group>
  );
};

const Weapon = () => {
  const groupRef = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!groupRef.current) return;
    groupRef.current.position.y = -0.45 + Math.sin(state.clock.elapsedTime * 2) * 0.005;
    groupRef.current.position.x = 0.55 + Math.cos(state.clock.elapsedTime * 1.5) * 0.005;
  });

  return (
    <group ref={groupRef}>
      <mesh position={[0.6, -0.5, -0.8]}>
        <boxGeometry args={[0.12, 0.18, 1.0]} />
        <meshStandardMaterial color="#222" roughness={0.1} metalness={0.9} />
      </mesh>
      <mesh position={[0.6, -0.65, -0.4]}>
        <boxGeometry args={[0.1, 0.35, 0.15]} />
        <meshStandardMaterial color="#111" />
      </mesh>
      <mesh position={[0.6, -0.38, -0.6]}>
        <boxGeometry args={[0.08, 0.08, 0.1]} />
        <meshStandardMaterial color="#ff0000" emissive="#ff0000" emissiveIntensity={2} />
      </mesh>
    </group>
  );
};

const LampPost = ({ position }: { position: [number, number, number] }) => (
  <group position={position}>
    <mesh position={[0, 4, 0]}>
      <cylinderGeometry args={[0.1, 0.15, 8]} />
      <meshStandardMaterial color="#333" />
    </mesh>
    <mesh position={[0.5, 7.8, 0]}>
      <boxGeometry args={[1, 0.2, 0.4]} />
      <meshStandardMaterial color="#333" />
    </mesh>
    <mesh position={[1, 7.5, 0]}>
      <boxGeometry args={[0.4, 0.4, 0.4]} />
      <meshStandardMaterial color="#fff" emissive="#fff" emissiveIntensity={5} />
    </mesh>
    <pointLight position={[1, 7.5, 0]} intensity={15} distance={20} color="#ffaa55" />
  </group>
);

const GameWorld = ({ 
  zombies, 
  onShoot, 
  onDamage,
  wave
}: { 
  zombies: ZombieData[], 
  onShoot: (id: string) => void, 
  onDamage: () => void,
  wave: number
}) => {
  const { raycaster, camera, scene } = useThree();
  const controls = usePlayerControls();
  const playerPos = useRef(new THREE.Vector3(0, GROUND_Y, 0));
  const verticalVelocity = useRef(0);
  const isOnGround = useRef(true);

  useFrame(() => {
    // Horizontal Movement
    const move = new THREE.Vector3();
    const forward = new THREE.Vector3(0, 0, -1).applyEuler(camera.rotation);
    const right = new THREE.Vector3(1, 0, 0).applyEuler(camera.rotation);
    
    forward.y = 0; forward.normalize();
    right.y = 0; right.normalize();

    if (controls.current['KeyW']) move.add(forward);
    if (controls.current['KeyS']) move.sub(forward);
    if (controls.current['KeyD']) move.add(right);
    if (controls.current['KeyA']) move.sub(right);

    move.normalize().multiplyScalar(PLAYER_SPEED);

    const nextX = camera.position.x + move.x;
    if (!checkObstacleCollision(nextX, camera.position.z, PLAYER_RADIUS)) {
      camera.position.x = nextX;
    }

    const nextZ = camera.position.z + move.z;
    if (!checkObstacleCollision(camera.position.x, nextZ, PLAYER_RADIUS)) {
      camera.position.z = nextZ;
    }

    // Vertical Movement (Jumping & Gravity)
    if (controls.current['Space'] && isOnGround.current) {
      verticalVelocity.current = JUMP_FORCE;
      isOnGround.current = false;
    }

    if (!isOnGround.current) {
      verticalVelocity.current -= GRAVITY;
      camera.position.y += verticalVelocity.current;

      if (camera.position.y <= GROUND_Y) {
        camera.position.y = GROUND_Y;
        verticalVelocity.current = 0;
        isOnGround.current = true;
      }
    }

    playerPos.current.copy(camera.position);
  });

  const handlePointerDown = (e: any) => {
    if (e.button !== 0) return; 

    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const intersects = raycaster.intersectObjects(scene.children, true);
    
    for (const intersect of intersects) {
      let current: any = intersect.object;
      while (current.parent && !current.userData?.id) {
        current = current.parent;
      }
      if (current.userData?.id) {
        onShoot(current.userData.id);
        break;
      }
    }
  };

  useEffect(() => {
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [zombies]);

  return (
    <>
      <Sky sunPosition={[100, 20, 100]} turbidity={0.1} rayleigh={0.5} mieCoefficient={0.005} mieDirectionalG={0.8} />
      <Stars radius={150} depth={50} count={1000} factor={4} saturation={0} fade speed={1} />
      <ambientLight intensity={1.5} />
      <directionalLight position={[20, 50, 20]} intensity={2.5} castShadow shadow-mapSize={[2048, 2048]} />
      
      <Plane args={[300, 300]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <meshStandardMaterial color="#555" roughness={0.8} metalness={0.2} />
      </Plane>

      {/* Industrial Arena Geometry */}
      <Box position={[0, 5, 40]} args={[80, 10, 2]} receiveShadow castShadow>
        <meshStandardMaterial color="#444" roughness={0.5} />
      </Box>
      <Box position={[0, 5, -40]} args={[80, 10, 2]} receiveShadow castShadow>
        <meshStandardMaterial color="#444" roughness={0.5} />
      </Box>
      <Box position={[40, 5, 0]} args={[2, 10, 80]} receiveShadow castShadow>
        <meshStandardMaterial color="#444" roughness={0.5} />
      </Box>
      <Box position={[-40, 5, 0]} args={[2, 10, 80]} receiveShadow castShadow>
        <meshStandardMaterial color="#444" roughness={0.5} />
      </Box>

      {/* Lamp Posts for realism */}
      <LampPost position={[35, 0, 35]} />
      <LampPost position={[-35, 0, -35]} />
      <LampPost position={[35, 0, -35]} />
      <LampPost position={[-35, 0, 35]} />

      {/* Scatter Elements */}
      <Box position={[15, 2, 15]} args={[4, 4, 4]} castShadow receiveShadow>
        <meshStandardMaterial color="#2d3436" />
      </Box>
      <Box position={[-20, 3, -10]} args={[6, 6, 6]} castShadow receiveShadow>
        <meshStandardMaterial color="#636e72" />
      </Box>
      <Box position={[0, 1.5, -25]} args={[12, 3, 2]} castShadow receiveShadow>
        <meshStandardMaterial color="#2d3436" />
      </Box>
      <Box position={[25, 6, -25]} args={[2, 12, 2]} castShadow receiveShadow>
        <meshStandardMaterial color="#2d3436" />
      </Box>

      {zombies.map(z => (
        <group key={z.id} userData={{ id: z.id }}>
          <RealisticZombie data={z} playerPos={playerPos.current} onAttack={onDamage} wave={wave} />
        </group>
      ))}

      <Weapon />
    </>
  );
};

export default function App() {
  const [gameState, setGameState] = useState<GameState>({
    health: 100,
    score: 0,
    isGameOver: false,
    isStarted: false,
    wave: 1
  });
  const [zombies, setZombies] = useState<ZombieData[]>([]);
  const [news, setNews] = useState<SurvivalNews[]>([]);
  const [tips, setTips] = useState<string>("Scanning frequencies...");
  const [analysis, setAnalysis] = useState<string>("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isHit, setIsHit] = useState(false);
  const lastHitTime = useRef<number>(Date.now());

  useEffect(() => {
    const fetchInfo = async () => {
      try {
        const data = await getSurvivalTips();
        setTips(data.text);
        setNews(data.links);
      } catch (e) {
        setTips("Unable to establish remote connection.");
      }
    };
    fetchInfo();
  }, []);

  useEffect(() => {
    if (!gameState.isStarted || gameState.isGameOver) return;
    const regenInterval = setInterval(() => {
      const now = Date.now();
      if (now - lastHitTime.current > REGEN_DELAY && gameState.health < 100) {
        setGameState(prev => ({
          ...prev,
          health: Math.min(100, prev.health + REGEN_RATE)
        }));
      }
    }, 1000);
    return () => clearInterval(regenInterval);
  }, [gameState.isStarted, gameState.isGameOver, gameState.health]);

  useEffect(() => {
    if (!gameState.isStarted || gameState.isGameOver) return;
    const interval = setInterval(() => {
      // Horde capacity increases with wave
      if (zombies.length < gameState.wave * 8) {
        // Safe spawning logic: try to find a spot that is not inside an obstacle
        let attempts = 0;
        let spawnPos: [number, number, number] | null = null;
        
        while (attempts < 15 && !spawnPos) {
          const angle = Math.random() * Math.PI * 2;
          const radius = 10 + Math.random() * 28;
          const tx = Math.cos(angle) * radius;
          const tz = Math.sin(angle) * radius;
          
          if (!checkObstacleCollision(tx, tz, ZOMBIE_RADIUS * 2)) {
            spawnPos = [tx, 0, tz];
          }
          attempts++;
        }

        if (spawnPos) {
          const newZombie: ZombieData = {
            id: Math.random().toString(36).substr(2, 9),
            position: spawnPos,
            health: 3 
          };
          setZombies(prev => [...prev, newZombie]);
        }
      }
      // Aggressive spawn interval: gets much faster as wave increases
    }, Math.max(400, 2500 / (0.5 + (gameState.wave * 0.5))));
    return () => clearInterval(interval);
  }, [gameState.isStarted, gameState.isGameOver, zombies.length, gameState.wave]);

  useEffect(() => {
    if (gameState.score > 0 && gameState.score % 10 === 0) {
      const nextWave = Math.floor(gameState.score / 10) + 1;
      if (nextWave !== gameState.wave) {
        setGameState(prev => ({ ...prev, wave: nextWave }));
        speakWarning(`Attention. Wave ${nextWave} starting.`);
      }
    }
  }, [gameState.score]);

  const handleShoot = (id: string) => {
    setZombies(prev => {
      const targetIndex = prev.findIndex(z => z.id === id);
      if (targetIndex === -1) return prev;
      
      const updatedZombies = [...prev];
      const target = { ...updatedZombies[targetIndex] };
      
      target.health -= 1;
      
      if (target.health <= 0) {
        setGameState(s => ({ ...s, score: s.score + 1 }));
        updatedZombies.splice(targetIndex, 1);
      } else {
        updatedZombies[targetIndex] = target;
      }
      
      return updatedZombies;
    });
  };

  const handleDamage = () => {
    setIsHit(true);
    lastHitTime.current = Date.now();
    setTimeout(() => setIsHit(false), 150);
    setGameState(prev => {
      const newHealth = prev.health - DAMAGE_PER_HIT;
      if (newHealth <= 0) {
        speakWarning("Vitality zero. Termination confirmed.");
        return { ...prev, health: 0, isGameOver: true };
      }
      return { ...prev, health: newHealth };
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsAnalyzing(true);
    const reader = new FileReader();
    reader.onloadend = async () => {
      const base64 = (reader.result as string).split(',')[1];
      try {
        const result = await analyzeTacticalImage(base64);
        setAnalysis(result);
        speakWarning("Strategic analysis complete.");
      } catch (err) {
        setAnalysis("Scan failed.");
      } finally {
        setIsAnalyzing(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const restartGame = () => {
    setGameState({ health: 100, score: 0, isGameOver: false, isStarted: true, wave: 1 });
    setZombies([]);
    lastHitTime.current = Date.now();
    speakWarning("Mission restarted. Good luck.");
  };

  return (
    <div className="relative w-full h-screen bg-[#111] overflow-hidden text-white font-mono">
      {isHit && (
        <div className="absolute inset-0 z-40 pointer-events-none bg-red-600/20 border-[30px] border-red-900/40 animate-pulse" />
      )}
      
      <div className="absolute inset-0 z-0">
        <Canvas shadows gl={{ antialias: true }}>
          <Suspense fallback={null}>
            <PerspectiveCamera makeDefault position={[0, GROUND_Y, 0]} />
            {gameState.isStarted && !gameState.isGameOver && (
              <>
                <PointerLockControls />
                <GameWorld zombies={zombies} onShoot={handleShoot} onDamage={handleDamage} wave={gameState.wave} />
              </>
            )}
          </Suspense>
        </Canvas>
      </div>

      {gameState.isStarted && !gameState.isGameOver && (
        <>
          <div className="crosshair" />
          <div className="absolute top-8 left-8 z-10 w-80">
            <div className="bg-black/80 p-5 border border-white/10 rounded-lg backdrop-blur-xl shadow-2xl">
              <div className="flex justify-between items-end mb-2">
                <span className="text-[10px] uppercase tracking-widest text-gray-500">Bio-Core Integrity</span>
                <span className={`text-4xl font-black ${gameState.health > 40 ? 'text-white' : 'text-red-600 animate-pulse'}`}>
                  {Math.round(gameState.health)}
                </span>
              </div>
              <div className="w-full h-4 bg-gray-900 overflow-hidden relative border border-white/5 rounded-full">
                <div 
                  className={`h-full transition-all duration-300 ease-out ${gameState.health > 40 ? 'bg-white' : 'bg-red-600'}`} 
                  style={{ width: `${gameState.health}%` }} 
                />
                {gameState.health < 100 && (Date.now() - lastHitTime.current > REGEN_DELAY) && (
                  <div className="absolute inset-0 bg-green-500/30 animate-pulse" />
                )}
              </div>
              <div className="mt-2 flex justify-between text-[8px] uppercase tracking-[0.4em] font-bold">
                <span className="text-gray-600">Unit ID: 7412</span>
                {gameState.health < 100 && (Date.now() - lastHitTime.current > REGEN_DELAY) && <span className="text-green-500">Regen Active</span>}
              </div>
            </div>
            
            <div className="mt-4 flex gap-3">
              <div className="bg-black/70 px-4 py-3 border border-white/5 flex-1 rounded-lg backdrop-blur-md">
                <p className="text-[8px] text-gray-500 uppercase tracking-widest mb-1">Confirmed</p>
                <p className="text-3xl font-black text-white">{gameState.score}</p>
              </div>
              <div className="bg-black/70 px-4 py-3 border border-white/5 flex-1 rounded-lg backdrop-blur-md">
                <p className="text-[8px] text-gray-500 uppercase tracking-widest mb-1">Threat</p>
                <p className="text-3xl font-black text-cyan-400">Lv.{gameState.wave}</p>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Intelligence Sidebar */}
      <div className="absolute right-8 top-8 bottom-8 w-80 z-20 hidden lg:flex flex-col gap-4 pointer-events-none">
        <div className="pointer-events-auto bg-black/90 border border-white/10 rounded-2xl overflow-hidden backdrop-blur-2xl flex flex-col h-full shadow-2xl">
          <div className="p-5 bg-white/5 border-b border-white/10">
            <h2 className="font-black text-[10px] uppercase tracking-[0.6em] text-cyan-300">Tactical Hub</h2>
          </div>
          
          <div className="flex-1 overflow-y-auto p-6 space-y-10 text-[11px] scrollbar-hide">
            <section>
              <h3 className="text-cyan-400 mb-4 uppercase font-bold tracking-widest border-l-2 border-cyan-400 pl-3">Intel Feed</h3>
              <div className="space-y-4">
                {news.length > 0 ? news.slice(0, 3).map((link, idx) => (
                  <a key={idx} href={link.url} target="_blank" rel="noopener noreferrer" className="block p-4 rounded-xl bg-white/5 border border-white/5 hover:bg-white/10 transition-all">
                    <span className="leading-relaxed block opacity-80">{link.title}</span>
                  </a>
                )) : <div className="h-20 bg-white/5 animate-pulse rounded-xl"></div>}
              </div>
            </section>

            <section>
              <h3 className="text-yellow-500 mb-4 uppercase font-bold tracking-widest border-l-2 border-yellow-500 pl-3">Recon Scanner</h3>
              <label className="block w-full cursor-pointer group">
                <div className="p-10 border-2 border-dashed border-white/10 rounded-2xl group-hover:border-yellow-500/50 group-hover:bg-yellow-500/5 transition-all text-center">
                  <i className="fas fa-satellite text-3xl mb-4 text-gray-600 group-hover:text-yellow-400"></i>
                  <p className="text-gray-600 text-[10px] uppercase tracking-widest group-hover:text-yellow-200">Upload Terrain Image</p>
                </div>
                <input type="file" className="hidden" accept="image/*" onChange={handleFileUpload} />
              </label>
              {isAnalyzing && <div className="mt-5 text-center animate-pulse text-yellow-500 text-[10px] uppercase tracking-widest">Decoding...</div>}
              {analysis && <div className="mt-5 p-5 bg-yellow-500/5 border border-yellow-500/20 text-yellow-100/90 italic leading-relaxed text-[11px] rounded-xl">{analysis}</div>}
            </section>

            <section>
              <h3 className="text-green-500 mb-4 uppercase font-bold tracking-widest border-l-2 border-green-500 pl-3">Survivor Logs</h3>
              <div className="text-gray-400 leading-relaxed bg-black/40 p-5 rounded-xl border border-white/5 text-[11px] font-sans">{tips}</div>
            </section>
          </div>
        </div>
      </div>

      {!gameState.isStarted && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#0a0a0a] p-10">
          <div className="text-center max-w-2xl">
            <div className="mb-6 text-cyan-400 text-[12px] tracking-[1.2em] uppercase animate-pulse font-black">Neural Link Stable</div>
            <h1 className="text-9xl font-black mb-6 tracking-tighter italic text-white">
              ZOMBIE <span className="text-red-600">FPS</span>
            </h1>
            <p className="text-gray-500 mb-16 uppercase tracking-[0.4em] text-[11px] leading-loose max-w-md mx-auto">
              Combat Protocol Active // Real-Time AI Support Enabled
            </p>
            <button 
              onClick={() => { setGameState(prev => ({ ...prev, isStarted: true })); speakWarning("Protocol initialized."); }}
              className="group relative px-32 py-10 bg-white text-black font-black uppercase tracking-[0.8em] text-sm overflow-hidden hover:text-white transition-all shadow-2xl hover:scale-110 active:scale-95"
            >
              <span className="relative z-10">Connect</span>
              <div className="absolute inset-0 bg-red-600 transform -translate-x-full group-hover:translate-x-0 transition-transform duration-500 ease-out"></div>
            </button>
            <div className="mt-24 flex justify-center gap-20 text-[10px] text-gray-600 uppercase tracking-widest font-black pt-10 border-t border-white/5">
              <div className="flex flex-col gap-2"><span>[WASD]</span><span>Move</span></div>
              <div className="flex flex-col gap-2"><span>[SPACE]</span><span>Jump</span></div>
              <div className="flex flex-col gap-2"><span>[CLICK]</span><span>Shoot</span></div>
            </div>
          </div>
        </div>
      )}

      {gameState.isGameOver && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur-3xl">
          <div className="text-center p-24">
            <h2 className="text-9xl font-black mb-4 text-white uppercase italic tracking-tighter">Dead</h2>
            <div className="flex justify-center gap-24 mb-20">
              <div className="text-center">
                <p className="text-8xl font-black text-white mb-2 italic">{gameState.score}</p>
                <p className="text-[12px] text-gray-500 uppercase tracking-widest font-bold">Infected Neutralized</p>
              </div>
            </div>
            <button onClick={restartGame} className="px-24 py-9 bg-red-600 text-white font-black uppercase tracking-[0.6em] text-xs hover:bg-white hover:text-red-600 transition-all shadow-2xl">Reconnect Link</button>
          </div>
        </div>
      )}
    </div>
  );
}
