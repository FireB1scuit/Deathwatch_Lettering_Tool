Deathwwatch_lettering_tool

# context, not 100% important for design, maybe for a cool flashy description or something?
in warhammer 40k there is the deathwatch, a sub-faction of space marines who their left arm and shoulder armor in silver with letters on it (litany xenomortis). however while many warhammer 40k models are available, not many deathwatch models are available (with all the letters and symbols on there). 
This tool is meant to let a user draw a region on a model, and have it be full of deathwatch letters.
This tool is also meant to let a user put in deathwatch symbols on any model they want. (including having the embossed symbol automatically warp along with the model)

# Main idea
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

* left vertical bar
    -- must display a button to go to any 

* main object mode
    -- align selected surface to ground just like in bambu studio Concept design\ims\align_surface_to_bottom.png

* add symbol feature mode. 
    --once placed/added in the symbol objects must be parented to the main object so that they stay in their relative place to the main objec.
    --chose from existing symbols or upload your own.
    -- place symbol where user clicks, align to surface with it pointing up.
    -- rotate selected symbol just like bambu studio Concept design\ims\symbol_adon_rotation.png
    -- move selected symbol just like bambu studio  Concept design\ims\symbol_adon_movement.png

* lettering mode
    

* top right export button

# functionalities

# reference examples
- lettering options from bambu studio, a few fonts and letter size settings
(this would also include distance from edge of region (sides, top , bottom) and spacing between lines)

- align surface to bottom
- rotation sliders of main model

# visual
the model must
!!TODO!!! see visual example x

# architecture
single page app, so that other then the initial download, all processing will happen on the client side

# deployment
Single page app deployed via github pages on the main branch.
any branch must also be able to run locally to verify it works correctly

# development
Scrum user stories/ git issiues
every issiue must happen on a different branch that will be merged upon completion.

