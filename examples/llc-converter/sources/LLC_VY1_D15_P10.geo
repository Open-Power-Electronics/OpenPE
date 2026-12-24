// OpenPE contributors 2026 | CERN-OHL-W-2.0 | VY1_D15_P10 fit model | See NOTICE.txt
SetFactory("OpenCASCADE");
Cylinder(1) = {5,-2.5,10,0,5,0,7.5};
Cylinder(2) = {0,0,-3.15,0,0,7.7,0.3};
Cylinder(3) = {10,0,-3.15,0,0,7.7,0.3};
Save "enclosure.step";
