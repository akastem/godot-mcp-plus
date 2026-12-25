// The interface check: every kind of problem on the right screens and languages, no false alarms, everything restored.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
fs.mkdirSync('build/qa',{recursive:true});
const root=fs.mkdtempSync(resolve('build/qa','ui-check-'));
fs.cpSync('tests/fixture',root,{recursive:true});
console.log('PROJECT',root);
const file=p=>join(root,p);
fs.writeFileSync(file('project.godot'),fs.readFileSync(file('project.godot'),'utf8').replace('Live Bridge Test','UI Check Test'));
fs.writeFileSync(file('ui.gd'),`extends Control
func _enter_tree():
	for row in [["de", "Steuerung anpassen", "Spiel fortsetzen"], ["en", "Controls", "Resume"]]:
		var t := Translation.new()
		t.locale = row[0]
		t.add_message("CONTROLS", row[1])
		t.add_message("RESUME", row[2])
		TranslationServer.add_translation(t)
	TranslationServer.set_locale("en")
`);
const node=(name,type,rect,more='',parent='.')=>`[node name="${name}" type="${type}" parent="${parent}"]\n${rect?`offset_left = ${rect[0]}.0\noffset_top = ${rect[1]}.0\noffset_right = ${rect[0]+rect[2]}.0\noffset_bottom = ${rect[1]+rect[3]}.0\n`:''}${more}\n`;
const text=t=>`text = "${t}"`;
fs.writeFileSync(file('ui.tscn'),`[gd_scene format=3]
[ext_resource type="Script" path="res://ui.gd" id="1"]
[sub_resource type="StyleBoxFlat" id="2"]
bg_color = Color(0.1, 0.2, 0.3, 1)
[node name="UI" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
script = ExtResource("1")
`+[
  // Real problems.
  node('Cut','Button',[20,20,120,40],text('CONTROLS')+'\nclip_text = true'),
  node('Short','Button',[20,380,90,40],text('CONTROLS')+'\nclip_text = true'),
  node('Edge','Button',[900,20,150,40],text('RESUME')),
  node('A','Label',[20,100,60,23],text('RESUME')),
  node('B','Label',[100,100,60,23],text('42')),
  node('Lines','Label',[20,150,100,30],text('one two three four five six seven eight')+'\nautowrap_mode = 2\nclip_text = true'),
  node('Frame','Panel',[300,100,80,40],'theme_override_styles/panel = SubResource("2")'),
  node('Out','Label',[10,8,60,23],text('RESUME'),'Frame'),
  node('Under','Label',[300,200,200,23],text('Health and mana')),
  node('Over','ColorRect',[300,205,40,40],'color = Color(1, 0, 0, 1)'),
  // Not problems.
  node('Fine','Label',[20,300,300,23],text('Score')+'\nhorizontal_alignment = 1'),
  node('Beside','Label',[250,300,60,23],text('7')),
  node('Parked','Label',[-500,300,200,23],text('Later')),
  node('Gone','Label',[100,100,60,23],text('Hidden')+'\nvisible = false'),
  node('Clear','Label',[100,100,60,23],text('Transparent')+'\nmodulate = Color(1, 1, 1, 0)'),
  node('Typed','Label',[20,330,40,23],text('A long story')+'\nclip_text = true\nvisible_characters = 3'),
  node('List','ScrollContainer',[500,300,100,40]),
  node('Rows','VBoxContainer',null,'','List'),
  ...[1,2,3,4,5].map(i=>node('Row'+i,'Label',null,text('Row '+i),'List/Rows')),
  node('Dialog','CanvasLayer',null,'layer = 5'),
  node('Box','ColorRect',[500,150,200,100],'color = Color(0, 0, 0, 1)','Dialog'),
  node('Ask','Label',[10,10,60,23],text('Quit?'),'Dialog/Box'),
  node('Below','Label',[520,170,60,23],text('Hidden by the dialog')),
  '[node name="World" type="Node2D" parent="."]\n',
  node('Tag','Label',[3000,3000,60,23],text('Enemy'),'World')
].join(''));
fs.writeFileSync(file('menu.gd'),`extends Node2D
func _enter_tree():
	TranslationServer.clear()
	var t := Translation.new()
	t.locale = "de"
	t.add_message("Continue the game", "Weiter")
	TranslationServer.add_translation(t)
	TranslationServer.set_locale("en")
`);
fs.writeFileSync(file('menu.tscn'),'[gd_scene format=3]\n[ext_resource type="Script" path="res://menu.gd" id="1"]\n[node name="Menu" type="Node2D"]\nscript = ExtResource("1")\n'+node('Go','Button',[20,20,90,40],text('Continue the game')+'\nclip_text = true')+node('Quit','Button',[900,20,150,40],text('Quit')));
const client=new Client({name:'ui-check-test',version:'1'},{capabilities:{}});
await client.connect(new StdioClientTransport({command:process.execPath,args:['build/index.js'],env:{...process.env},stderr:'ignore'}));
const raw=async(name,args={})=>{const r=await client.callTool({name:'catalog_call',arguments:{name:'live_'+name,args}},undefined,{timeout:120000});return {error:r.isError===true,text:r.content[0].text,image:r.content[1]};};
const call=async(name,args)=>{const r=await raw(name,args);assert(!r.error,name+' '+r.text.slice(0,900));return JSON.parse(r.text);};
const refuse=async(args,why)=>{const r=await raw('ui_check',args);assert(r.error,'must fail: '+r.text.slice(0,300));assert.match(r.text,why);};
const evaluate=async code=>{const {result}=await call('game_eval',{code});return typeof result==='string'?JSON.parse(result):result;};
const state=()=>evaluate('var w: Window = tree.root\nreturn JSON.stringify([w.content_scale_mode, w.content_scale_aspect, w.content_scale_stretch, w.content_scale_factor, str(w.content_scale_size), str(w.get_visible_rect().size), str(w.size), TranslationServer.get_locale(), TranslationServer.pseudolocalization_enabled])');
const stretch=code=>evaluate('var w: Window = tree.root\n'+code+'\nreturn "1"');
const brief=r=>r.issues.map(i=>[i.problem,i.node.replace('/root/UI/',''),i.with?.replace('/root/UI/','')??'',i.screens].flat().join('|')).sort();
try{
  await call('open',{projectPath:root,scene:'res://lab.tscn',install:true});
  await call('run_scene',{scene:'res://ui.tscn'});
  // Without stretching the screen is the layout.
  await stretch('w.content_scale_mode = Window.CONTENT_SCALE_MODE_DISABLED');
  const before=await state();
  const shot=await raw('ui_check',{sizes:['1280x720','1000x600'],locales:['en','de']});
  assert(!shot.error,shot.text);
  let r=JSON.parse(shot.text);
  console.log(JSON.stringify(brief(r),null,1));
  assert.deepEqual(brief(r),[
    'covered|Under|Over|all',
    'out_of_panel|Frame/Out|Frame|1280x720 de|1000x600 de',
    'over_the_edge|Edge||1000x600 en|1000x600 de',
    'overlap|A|B|1280x720 de|1000x600 de',
    'text_cut|Cut||1280x720 de|1000x600 de',
    'text_cut|Short||1280x720 de|1000x600 de',
    'text_cut|Lines||all'].sort());
  assert.deepEqual([r.passed,r.checked,r.always_off_screen],[false,4,['/root/UI/Parked','/root/UI/World/Tag']]);
  const known=brief(r);
  assert.equal(r.issues.find(i=>i.node.endsWith('Edge')).detail,'right 50 px');
  assert.equal(shot.image?.mimeType,'image/png');
  assert(fs.existsSync(r.absolute_path)&&r.pictures.length>=2);
  assert.deepEqual(await state(),before);

  // Only one part, only one language, nothing wrong: no picture.
  r=await call('ui_check',{node_path:'/root/UI/Fine',sizes:['1280x720']});
  assert.deepEqual([r.passed,r.issues,r.resource_path,r.locales],[true,[],undefined,['de','en']]);
  // Longer texts without a translation.
  r=await call('ui_check',{node_path:'/root/UI/Short',sizes:['1280x720'],locales:['en','pseudo']});
  assert.deepEqual(brief(r),['text_cut|Short||1280x720 pseudo']);
  assert.deepEqual(await state(),before);

  // The stretch settings of the project decide which area a screen gets.
  const layouts=async(aspect,factor=1)=>{
    await stretch(`w.content_scale_mode = Window.CONTENT_SCALE_MODE_CANVAS_ITEMS\nw.content_scale_size = Vector2i(800, 450)\nw.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_${aspect}\nw.content_scale_factor = ${factor}`);
    const old=await state();
    const {layouts}=await call('ui_check',{sizes:['1600x900','1280x720','2100x900','1200x900'],locales:['en'],return_base64:false});
    assert.deepEqual(await state(),old);
    return layouts;
  };
  assert.deepEqual(await layouts('KEEP'),{'800x450':['1600x900','1280x720','2100x900','1200x900']});
  assert.deepEqual(await layouts('EXPAND'),{'800x450':['1600x900','1280x720'],'1050x450':['2100x900'],'800x600':['1200x900']});
  assert.deepEqual(await layouts('KEEP_HEIGHT'),{'800x450':['1600x900','1280x720','1200x900'],'1050x450':['2100x900']});
  assert.deepEqual(await layouts('KEEP_WIDTH',0.5),{'1600x900':['1600x900','1280x720','2100x900'],'1600x1200':['1200x900']});
  // Godot itself agrees with these numbers.
  await stretch('w.content_scale_factor = 1.0\nw.content_scale_aspect = Window.CONTENT_SCALE_ASPECT_EXPAND\nw.size = Vector2i(840, 360)');
  await sleep(500);
  const [,,,,,visible,size]=await state();
  if(size==='(840, 360)')assert.equal(visible,'(1050.0, 450.0)');else console.log('The window kept its size',size);

  await stretch('w.content_scale_mode = Window.CONTENT_SCALE_MODE_DISABLED\nw.content_scale_size = Vector2i(800, 450)');
  // What one can see through hides nothing: a shader, a frame, a button without a picture. A closed picture does.
  const cover=code=>evaluate('var l: Node = tree.root.get_node_or_null("Cover")\nif l:\n\tl.free()\nvar layer := CanvasLayer.new()\nlayer.name = "Cover"\nlayer.layer = 50\ntree.root.add_child(layer)\n'+code+'\nc.set_anchors_preset(Control.PRESET_FULL_RECT)\nlayer.add_child(c)\nreturn "1"');
  const both={sizes:['1280x720','1000x600'],locales:['en','de'],return_base64:false};
  const picture=(edge,middle)=>'var img := Image.create(64, 64, false, Image.FORMAT_RGBA8)\nimg.fill(Color(0, 0, 0, '+edge+'))\nimg.fill_rect(Rect2i(8, 8, 48, 48), Color(0, 0, 0, '+middle+'))\n';
  for(const [name,code,hides] of [
    ['shader','var s := Shader.new()\ns.code = "shader_type canvas_item; void fragment() { COLOR.a = 0.1; }"\nvar c := ColorRect.new()\nc.material = ShaderMaterial.new()\nc.material.shader = s'],
    ['frame',picture(1,0)+'var c := TextureRect.new()\nc.texture = ImageTexture.create_from_image(img)'],
    ['faded','var c := ColorRect.new()\nc.modulate.a = 0.2'],
    ['flat button','var c := Button.new()\nc.flat = true'],
    ['empty button','var c := TextureButton.new()'],
    ['round picture',picture(0,1)+'var c := TextureRect.new()\nc.texture = ImageTexture.create_from_image(img)',true],
    ['color','var c := ColorRect.new()',true]]){
    await cover(code);
    r=await call('ui_check',both);
    if(hides)assert(!r.issues.length&&r.not_checked.covered>5,name+JSON.stringify(brief(r)));
    else assert.deepEqual(brief(r),known,name);
  }
  await evaluate('tree.root.get_node("Cover").free()\nreturn "1"');

  // One screen: outside only there is a problem, outside on the screen of the project too is parked.
  await evaluate('var b := Button.new()\nb.name = "Far"\nb.text = "7"\nb.position = Vector2(700, 400)\nb.size = Vector2(60, 30)\ntree.root.get_node("UI").add_child(b)\nreturn "1"');
  r=await call('ui_check',{sizes:['600x400'],locales:['en'],return_base64:false});
  assert(brief(r).includes('off_screen|Far||all'),JSON.stringify(brief(r)));
  // Edge lies outside the 800 pixels of the project too.
  assert.deepEqual(r.always_off_screen,['/root/UI/Edge','/root/UI/Parked','/root/UI/World/Tag']);
  await evaluate('tree.root.get_node("UI/Far").free()\nreturn "1"');

  // A part of the tree keeps what its parents do: the list scrolls, a closed menu is not there.
  r=await call('ui_check',{node_path:'/root/UI/List/Rows',sizes:['520x310','640x320'],locales:['en'],return_base64:false});
  assert.deepEqual([r.passed,r.always_off_screen],[true,undefined],JSON.stringify(brief(r)));
  await refuse({node_path:'/root/UI/Gone'},/not visible/);

  // Every default works while time is frozen.
  await call('step_frames',{frames:1,freeze:true});
  r=await call('ui_check',{});
  assert(r.checked>=4&&r.issues.length);
  for(const [args,why] of [[{locales:['fr']},/No translation for fr.*de, en|No translation for fr.*en, de/],[{node_path:'/root/None'},/Node not found/],[{sizes:['big']},/pattern/],
    [{sizes:['1280x720'],locales:[]},/fewer/]])await refuse(args,why);
  const plan=await call('review_run',{steps:[{tool:'ui_check',args:{sizes:['1280x720']}}]});
  assert.equal(plan.passed,false);
  await call('step_frames',{frames:1,freeze:false});
  await call('stop_scene');

  // A menu under a Node2D, and texts written in English with only a German translation.
  await call('run_scene',{scene:'res://menu.tscn'});
  await stretch('w.content_scale_mode = Window.CONTENT_SCALE_MODE_DISABLED');
  r=await call('ui_check',{sizes:['1280x720','1000x600'],return_base64:false});
  assert.deepEqual(r.locales,['de','en']);
  assert.deepEqual(brief(r),['over_the_edge|/root/Menu/Quit||1000x600 de|1000x600 en','text_cut|/root/Menu/Go||1280x720 en|1000x600 en'].sort());
  assert.deepEqual((await call('ui_check',{sizes:['1280x720'],locales:['en_US','de'],return_base64:false})).locales,['en_US','de']);
  // With a camera the same buttons move with the world.
  await evaluate('tree.root.get_node("Menu").add_child(Camera2D.new())\nreturn "1"');
  r=await call('ui_check',{sizes:['1280x720','1000x600'],return_base64:false});
  assert(!r.issues.some(i=>i.problem==='over_the_edge')&&r.not_checked.in_world>0,JSON.stringify(r));
  await call('stop_scene');
  console.log('UI CHECK PASS');
}finally{
  const {editorRunning}=await call('status');
  fs.writeFileSync(join(root,'.godot/finish-test'),'quit');
  for(let i=0;editorRunning&&i<60;i++){await sleep(250);if(!(await call('status')).editorRunning)break;}
  await client.close();
}
