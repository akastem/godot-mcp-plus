export const editorFX=['set_material','setup_lighting','set_material_3d','setup_environment',
  'create_shader','read_shader','edit_shader','assign_shader_material','set_shader_param','get_shader_params',
  'create_particles','set_particle_material','set_particle_color_gradient','apply_particle_preset','get_particle_info'];

const path={type:'string',description:'Path relative to the running scene root.'};
const target={node_path:path,resource:{type:'string',description:'Optional nested resource. E.g. environment, process_material, draw_pass_1.material, surface_0, material_override.'}};
const changes={type:'array',minItems:1,maxItems:64,items:{type:'object',properties:{...target,properties:{type:'object',description:'Map of editable fields from live_fx_inspect. Vectors and sRGB colors are number arrays. Shader uniforms use shader_parameter/name.'}},required:['node_path','properties']}};
const frames={type:'integer',minimum:5,maximum:300},warmup={type:'integer',minimum:5,maximum:180};
export const editorPanel={name:'live_fx_edit',description:'Inspect a visual node or resource with node_path, or pass changes to edit the CURRENT open scene as a single undo action. Use live_save_scene separately. Local resources may be shared. No game required. To give a node a new material use live_set_material, for the running game live_scene_batch_edit.',inputSchema:{type:'object',properties:{scene_path:{type:'string'},...target,filter:{type:'string'},changes,dry_run:{type:'boolean'}},required:['scene_path']}};
const vector={type:'array',items:{type:'number'},minItems:3,maxItems:3};
function tool(name,description,properties={},required=[]) {
  return {name:'live_'+name,description:'Running game. '+description,inputSchema:{type:'object',properties,required,additionalProperties:false}};
}
export const runtimeFX=[
  tool('flicker_measure','Measure how much the picture flickers over consecutive rendered frames. Screen mode uses temporal luma sigma (0..255). Supply plane [nx,ny,nz,d] for n dot world = d to track a planar ROI during camera motion, measuring normalized second differences. Heatmap and peak refer to first frame. Avoid moving objects, overlays and occlusions. Readback changes timing.',{
    roi:{type:'array',items:{type:'integer'},minItems:4,maxItems:4,description:'x,y,width,height in first frame'},
    frames:{type:'integer',minimum:4,maximum:64},warmup:{type:'integer',minimum:0,maximum:180},
    yaw_step:{type:'number',minimum:-0.02,maximum:0.02,description:'Controlled radians of yaw per sample, requires plane and fixed camera position. Restores pose.'},
    plane:{type:'array',items:{type:'number'},minItems:4,maxItems:4},
    stride:{type:'integer',minimum:1,maximum:1024},threshold:{type:'number',exclusiveMinimum:0,maximum:255},heatmap:{type:'boolean'},
    timeline:{type:'boolean',description:'Screen mode only. Return per-frame mean luma, dark/bright sample percentages, near-black frames and largest brightness step. Useful for blinks, fades and exposure transitions. These intentional changes also affect sigma.'},
    frame_step:{type:'integer',minimum:1,maximum:16,description:'Rendered frames between samples. Default 1. At most 600 rendered frames including warmup.'},
    inline_heatmap:{type:'boolean',description:'Set false to save the PNG in the project without transferring it inline.'}
  }),
  tool('light_inventory','List light types, colors, energy, shadows, probes, environment effects, GPU particles and renderer.'),
  tool('fx_inspect','Discover editable rendering parameters, types, linked resources and uniforms. Includes active material via surface_N.',{...target,filter:{type:'string'}},['node_path']),
  tool('fx_apply','Set lights, GI, shadows, volumetric fog, postprocessing, material, particle and uniform properties in memory. Applies at once unless dry_run=true, and live_transaction cannot undo it. To try a change and take it back use live_scene_batch_edit, to keep it in the scene live_fx_edit. Shared resources affect all users. No scene save.',{changes,dry_run:{type:'boolean'}},['changes']),
  tool('light_meter','Measure the brightness of the picture. Saves a rendered frame and samples post-tonemap display luma, 16 histogram bins, dark (<3%) and highlight (any channel >=98%) percentages, luma percentiles 1/10/50/90/99, range (p99 - p1), standard deviation and saturation. A small range means a flat picture. Optional inline false color map: blue dark, red bright.',{heatmap:{type:'boolean'},roi:{type:'array',items:{type:'integer'},minItems:4,maxItems:4,description:'Pixel x, y, width, height'}}),
  tool('gpu_profile','Tell whether the graphics card or the processor limits drawing: viewport CPU and GPU render times in milliseconds after warmup. Null means unavailable. Also reports wall clock frame intervals and the resolution that was rendered, which can differ from the window.',{frames,warmup}),
  tool('fx_compare','Measure what ONE set of visual changes costs and how it looks: profile and capture before and after, restore, pixel-diff the pair. To choose among several variants use live_quality_optimizer. Keep camera and simulation stable. Times are whole viewport deltas.',{changes,frames,warmup},['changes']),
  tool('light_trace','Trace a segment against shadow-casting static mesh triangles, no physics collider required. Ignores alpha textures and deformations.',{from:vector,to:vector},['from','to'])
];
