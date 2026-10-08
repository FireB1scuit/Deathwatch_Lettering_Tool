Deathwwatch_lettering_tool

# context, not 100% important for design, maybe for a cool flashy description or something?
in warhammer 40k there is the deathwatch, a sub-faction of space marines who their left arm and shoulder armor in silver with letters on it (litany xenomortis). however while many warhammer 40k models are available, not many deathwatch models are available (with all the letters and symbols on there). 
This tool is meant to let a user draw a region on a model, and have it be full of 3d deathwatch letters.
This tool is also meant to let a user put in deathwatch symbols on any model they want. (including having the embossed symbol automatically warp along with the model)

# Main idea and functionalities
the user must be able to draw a region on the inputted 3d model 


* starting point
    -- tell user to drop in their own stl or 3mf 
    -- or to make use of a test model, (a simple model that is already in the page)
    -- at any point if the user drops a new model into the app while active the page will now delete all progress made and make use of the new model (after the user agrees to it via a "saveguard" popup question to either start on a new model or keep using the current one)

* main app:
    
* top left bar (starts out in lettering mode)
    -- button to go into symbol mode
    -- button to go into lettering mode
    -- button to go into main object mode
    -- whenever the user in in a mode

* left vertical bar (displays all objects/things in the scene)
    -- automatically goes into main object mode when the main object is selected
    -- automatically goes into lettering mode when a lettering line point or region is selected
    -- automatically goes into symbol mode when a symbol is selected.

* main object mode. (when in this mode; options must appear on the right bar, when a specific object/thing in this mode is selected, all options for that specific one must be visible in the right bar)
    -- align selected surface to ground just like in bambu studio Concept design\ims\align_surface_to_bottom.png
    -- align surface to bottom
    -- rotation sliders of main model

* add symbol feature mode. (symbols will be provided in a folder later, for now just keep it to a square, circle and triangle). (when in this mode; options must appear on the right bar, when a specific object/thing in this mode is selected, all options for that specific one must be visible in the right bar)
    -- getting into symbol mode via the top bar (or by pressing esc.) ( when working on a specific symbol it then goes back into symbols mode where you must select a feature) highlight all symbols so the user knows it can select one. (or one can be added).
    -- a button to make a copy of the selected symbol

    -- once placed/added in the symbol objects must be parented to the main object so that they stay in their relative place to the main object.
    -- chose from existing symbols or upload your own.
    -- place symbol where user clicks, align to surface with it pointing up.
    -- rotate selected symbol just like bambu studio Concept design\ims\symbol_adon_rotation.png
    -- move selected symbol just like bambu studio  Concept design\ims\symbol_adon_movement.png
    -- scale selected symbol just like in bambu studio
    -- button to warp the symbol to the surface of the model its going on
    -- manuall warp selected symbol to wanted 

* lettering mode (when in this mode; options must appear on the right bar, when a specific object/thing in this mode is selected, all options for that specific one must. be visible in the right bar)
    a region exists of whatever is drawn inside that region. a region 'object' can have multiple drawn regions in there, however they all follow the same infill text and stuff etc.

    * * a way to make a region where the letters will be filled in. (letters in all regions will be filled in via a generate button)
    -- brush mode to draw a region onto the model for letters to be
    -- brush mode must have a round, square,triangular and single vertex.
    -- a way to set the brush size
    -- a way to rotate the letters in the region (only one axis, like the horizontal axis but relative to the model surface)
    -- a bucket tool to automatically fill in a region based on surrounding equally flat surfaces from the starting point (and a curve/angle max)
    -- a lasso brush brush tool option that automatically fills in the area inside the lasso'ed region.
    * * a way to make letters in a single line
    -- a single point that can be placed anywhere on the model
    -- letters must have a rotation slider
    * * the letters
    -- each non connection region and point must be able to be handled separately
    -- a button way to automatically fill in the letters based on a selected preset.
    -- a way to manually type in the words (within the allowed amount of character spaces)
    -- a way to set the spacing between characters
    -- a way to set the spacing between lines
    -- a way to set the letter size
    -- a way to set how far the letters extend out
    -- a way to set how far the letters extend into the geometry
    -- a way to set how far the clearance spacing from the edge of the region must be for the sides, top and buttom of letters to the edge of the region.

* top right export button

# reference examples
- lettering options from bambu studio, a few fonts and letter size settings
(this would also include distance from edge of region (sides, top , bottom) and spacing between lines)

# visual
search on the internet and take note of the colors for 'warhammer 40k deathwatch', do not copy any images but you can make use of their colors
put placeholders where you think its needed. like for the main logo, i will take care of those later.

-- object (including all symbols and letterings) must be displayed in light-gray
-- black/darkgray gradient background (so that its not too dull)
use gray/silver gradient with black text for the left and right bars.

* top bar
a small top bar static above every other that displays the website name in the middle.
(keep this one noticable but still small and non intrusive) 
* top right visuals tool bar
-- a button to toggle wireframe on and off 
-- a button to toggle the displayed model have shadows on or off
-- a button to toggle the model display from gray to reflective silver (as the deathwatch have it would)

# architecture
single page app, so that other then the initial download, all processing will happen on the client side

# deployment
Single page app deployed via github pages on the main branch.
any branch must also be able to run locally to verify it works correctly

# development
this is the starting point, just go for it and make it, further new things will be done with git issiues later
