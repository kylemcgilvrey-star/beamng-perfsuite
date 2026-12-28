// A small made-up car in the way the game writes them: comments, missing commas, slots in both styles.
export const CAR = `// made up for the tests
{
"tcar_engine_v8": {
    "information":{"authors":"x", "name":"Test V8", "value":2500}
    "slotType" : "tcar_engine",
    "slots": [
        ["type", "default", "description"]
        ["tcar_enginemounts","tcar_enginemounts", "Engine Mounts", {"coreSlot":true}],
        ["tcar_intake_v8","tcar_intake_v8", "Intake", {"coreSlot":true}],
        ["tcar_internals_v8","tcar_internals_v8", "Internals", {"coreSlot":true}],
        ["tcar_ecu_v8","tcar_ecu_v8", "Engine Management", {"coreSlot":true}],
        ["tcar_transmission","tcar_transmission_4M", "Transmission"],
    ],
    "powertrain" : [["type", "name", "inputName", "inputIndex"], ["combustionEngine", "mainEngine", "dummy", 0]],
    "mainEngine": { "torque":[["rpm", "torque"] [0, 0] [500, 180.5] [3000, 400] [6000, 300],], "idleRPM":750, "maxRPM":6000, "inertia":0.2, "friction":20, "dynamicFriction":0.02, "requiredEnergyType":"gasoline", "energyStorage": "mainTank", "torqueReactionNodes:":["e1l","e2l","e4r"], "revLimiterCutTime":0.1, "soundConfig":"soundConfig", "soundConfigExhaust":"soundConfigExhaust", "waterCoolant":true },
    "soundConfig": {"sampleName": "V8_1_engine", "fundamentalFrequencyCylinderCount": 8, "mainGain": -6 }
    "soundConfigExhaust": {"sampleName": "V8_1_exhaust", "fundamentalFrequencyCylinderCount": 8},
    "vehicleController": { "clutchLaunchStartRPM":1500, "highShiftUpRPM": 5800, "automaticModes":"PRND" }, /* a comment */
    "nodes":[ ["id", "posX", "posY", "posZ"], {"frictionCoef":0.5}, {"nodeWeight":30.5}, ["e1l", 0.1, -1.0, 0.3], ["e2l", 0.1, -0.5, 0.3], {"nodeWeight":25}, ["e4r", -0.1, -1, 0.6, {"nodeWeight":20.}], ["e3r", -0.1, -0.5, 0.6] ],
},
"tcar_engine_i4": {
    "information":{"authors":"x", "name":"Test four"}, "slotType":"tcar_engine",
    "slots2": [["name","allowTypes","denyTypes","default","description"], ["tcar_intake_i4",["tcar_intake_i4"],[],"tcar_intake_i4","Intake",{"coreSlot":true}], ["tcar_ecu_i4",["tcar_ecu_i4"],[],"tcar_ecu_i4","ECU"], ["tcar_transmission",["tcar_transmission"],[],"tcar_transmission_4M","Transmission"]],
    "powertrain" : [["type", "name", "inputName", "inputIndex"], ["combustionEngine", "mainEngine", "dummy", 0]],
    "mainEngine": { "torque":[["rpm", "torque"], [0, 0], [6000, 150]], "idleRPM":800, "maxRPM":6500, "requiredEnergyType":"gasoline" }, "soundConfig": {"sampleName":"I4_1","fundamentalFrequencyCylinderCount": 4}, "nodes":[["id","posX","posY","posZ"],{"nodeWeight":22},["e1l",0,0,0],["e2l",0,1,0],["e3r",1,0,0]]
},
"tcar_intake_v8": { "information":{"name":"Stock"}, "slotType":"tcar_intake_v8", "slots":[["type","default","description"],["tcar_header_v8","tcar_header_v8","Exhaust Manifold",{"coreSlot":true}]], "flexbodies":[["mesh","[group]:"],["tcar_intake",["tcar_engine"]]], "mainEngine":{ "torqueModIntake":[["rpm","torque"],[0,0],[5000,-10]], "torqueReactionCoef": 1.5 } },
"tcar_intake_v8_turbo": { "information":{"name":"Turbo"}, "slotType":"tcar_intake_v8", "slots":[["type","default","description"],["tcar_header_v8","tcar_header_v8","Exhaust Manifold",{"coreSlot":true}]], "turbocharger":{"bovSoundFileName":"event:>Bov","turboSizeCoef":0.4,"wastegateStart":8,"pressurePSI":[[0,-3],[30000,2]],"engineDef":[[0,0,0],[6000,0.7,0.4]]}, "variables":[["name"],["$boost"]], "mainEngine":{"turbocharger":"turbocharger","instantAfterFireCoef":1} },
"tcar_intake_i4": { "slotType":["tcar_intake_i4"], "mainEngine":{} },
"tcar_internals_v8": { "slotType":"tcar_internals_v8", "mainEngine":{"$*friction":1} },
"tcar_ecu_v8": { "slotType":"tcar_ecu_v8", "mainEngine":{"revLimiterRPM":6000} },
"tcar_ecu_i4": { "slotType":"tcar_ecu_i4", "mainEngine":{"revLimiterRPM":6500} },
"tcar_diesel": { "slotType":"tcar_engine", "mainEngine":{"torque":[["rpm","torque"],[0,0]],"requiredEnergyType":"diesel"} }
}`;
export const BROKEN = '{"mainEngine" {';
