# Godot GDScript player controller
@tool
class_name Player
extends CharacterBody2D

signal health_changed(new_value: int)

@export var speed: float = 240.0
@onready var sprite: Sprite2D = $Visual/Sprite2D
@onready var hud := %HudLabel

const MAX_HP := 100
var tag := &"player"
var path := ^"Visual/Sprite2D"

func _physics_process(delta: float) -> void:
    var dir := Input.get_vector("left", "right", "up", "down")
    velocity = dir * speed
    move_and_slide()
    var rem := MAX_HP % 10
    health_changed.emit(rem)
